-- Owner: Vinayak (P4 / guarded shop workflows and immutable receipt snapshots)
-- Additive shop contracts; see docs/shop-implementation.md for P1 handoff.
alter table public.invoices add column receipt jsonb;
create table public.shop_sale_requests (
  store_id uuid not null references public.stores,
  request_id uuid not null,
  invoice_id uuid not null references public.invoices,
  payload jsonb not null,
  primary key(store_id,request_id)
);
alter table public.shop_sale_requests enable row level security;
revoke all on public.shop_sale_requests from public,anon,authenticated;

create function public.shop_catalog(q text default '', ids uuid[] default '{}')
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if cardinality(ids)>1000 then raise exception 'Maximum 1000 medicine IDs'; end if;
  return coalesce((select jsonb_agg(to_jsonb(m) - 'search_tsv' || jsonb_build_object('medicine_id',m.id))
    from (select * from public.medicines
      where (cardinality(ids)>0 and id=any(ids)) or
        (cardinality(ids)=0 and (q='' or barcode=q or brand ilike '%'||q||'%'
          or generic_name ilike '%'||q||'%'))
      order by (barcode=q) desc nulls last,brand,id
      limit case when cardinality(ids)>0 then 1000 else 100 end) m),'[]');
end $$;

create function public.shop_inventory(store_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.owns_store(store_id) then raise exception 'Forbidden'; end if;
  return coalesce((select jsonb_agg(to_jsonb(b) || jsonb_build_object(
    'qty',public.batch_qty(b.id),'effective_price',public.effective_price(b),
    'brand',m.brand,'rx_required',m.rx_required,'pack_size',m.pack_size)
    order by b.expiry_date,m.brand,b.id)
    from public.batches b join public.medicines m on m.id=b.medicine_id
    where b.store_id=shop_inventory.store_id),'[]');
end $$;

create function public.save_shop_profile(store_id uuid,name text,address text,pincode text,
  phone text,lat double precision,lng double precision,pharmacist_name text,
  licence_no text,gstin text,hours jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare sid uuid; day jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if nullif(trim(name),'') is null or nullif(trim(address),'') is null
    or coalesce(pincode,'') !~ '^[0-9]{6}$' or coalesce(phone,'') !~ '^[+0-9 ()-]{7,20}$'
    or lat is null or lng is null or lat not between -90 and 90 or lng not between -180 and 180
    or nullif(trim(pharmacist_name),'') is null or nullif(trim(licence_no),'') is null
    or jsonb_typeof(hours) is distinct from 'object'
    or jsonb_typeof(hours->'weekly') is distinct from 'array'
    then raise exception 'Invalid store profile'; end if;
  if jsonb_array_length(hours->'weekly')<>7 then raise exception 'Supply seven days of hours'; end if;
  for day in select value from jsonb_array_elements(hours->'weekly') loop
    if jsonb_typeof(day->'closed') is distinct from 'boolean' or
      (not (day->>'closed')::boolean and
        (coalesce(day->>'from','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
         or coalesce(day->>'to','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
         or day->>'from'>=day->>'to'))
      then raise exception 'Invalid opening hours (same-day intervals required)'; end if;
  end loop;
  if store_id is null then
    return public.onboard_store(trim(name),trim(address),pincode,phone,lat,lng,
      trim(pharmacist_name),trim(licence_no),nullif(trim(gstin),''),hours);
  end if;
  if not public.owns_store(store_id) then raise exception 'Forbidden'; end if;
  perform public.lock_store(store_id);
  update public.stores s set name=trim(save_shop_profile.name),address=trim(save_shop_profile.address),
    pincode=save_shop_profile.pincode,phone=save_shop_profile.phone,
    geog=extensions.st_setsrid(extensions.st_makepoint(lng,lat),4326)::extensions.geography,
    pharmacist_name=trim(save_shop_profile.pharmacist_name),hours=save_shop_profile.hours
    where s.id=store_id returning s.id into sid;
  insert into public.store_private(store_id,licence_no,gstin)
    values(sid,trim(licence_no),nullif(trim(gstin),''))
    on conflict on constraint store_private_pkey do update
      set licence_no=excluded.licence_no,gstin=excluded.gstin;
  return sid;
end $$;

-- Keep the frozen signature; enforce validation for every caller, including pickup.
alter function public.create_invoice(uuid,jsonb,text,jsonb,numeric,jsonb) rename to create_invoice_internal;
-- Rebind qualified parameters to the renamed function's implicit PL/pgSQL label.
create or replace function public.create_invoice_internal(store_id uuid,items jsonb,payment_mode text,
  customer jsonb default null,discount numeric default 0,rx_details jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare inv uuid; item jsonb; needed integer; take integer; b public.batches;
  med uuid; amount numeric=0; rate numeric; line numeric;
begin
  if not public.owns_store(store_id) then raise exception 'Forbidden'; end if;
  if jsonb_array_length(items) not between 1 and 100 or discount<0 then raise exception 'Invalid sale'; end if;
  perform public.lock_store(store_id);
  insert into public.invoices(store_id,payment_mode,customer,discount,rx_details)
    values(store_id,payment_mode,customer,discount,rx_details) returning id into inv;
  for item in select value from jsonb_array_elements(items) loop
    med=(item->>'medicine_id')::uuid; needed=(item->>'qty')::integer;
    if needed is null or needed<=0 then raise exception 'Invalid quantity'; end if;
    if exists(select 1 from public.medicines where id=med and rx_required) and
      (coalesce(rx_details->>'verified_by','')='' or coalesce(rx_details->>'reference','')='')
      then raise exception 'Pharmacist prescription verification required'; end if;
    for b in select * from public.batches x where x.store_id=create_invoice_internal.store_id
      and x.medicine_id=med and x.expiry_date>=current_date
      order by x.expiry_date,x.id for update loop
      take=least(needed,public.batch_qty(b.id));
      if take>0 then
        rate=public.effective_price(b); line=round(rate*take,2);
        insert into public.stock_movements(store_id,batch_id,type,qty,ref_id)
          values(store_id,b.id,'sale',-take,inv);
        insert into public.invoice_items(invoice_id,batch_id,medicine_id,qty,rate,line_total)
          values(inv,b.id,med,take,rate,line);
        amount=amount+line; needed=needed-take;
      end if;
      exit when needed=0;
    end loop;
    if needed>0 then raise exception 'Insufficient unexpired stock'; end if;
  end loop;
  if discount>amount then raise exception 'Discount exceeds subtotal'; end if;
  update public.invoices set subtotal=amount,total=amount-create_invoice_internal.discount where id=inv;
  return (select to_jsonb(i)||jsonb_build_object('items',
    (select jsonb_agg(to_jsonb(ii)) from public.invoice_items ii where invoice_id=inv))
    from public.invoices i where id=inv);
end $$;
revoke all on function public.create_invoice_internal(uuid,jsonb,text,jsonb,numeric,jsonb)
  from public,anon,authenticated;
create function public.create_invoice(store_id uuid,items jsonb,payment_mode text,
  customer jsonb default null,discount numeric default 0,rx_details jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; snapshot jsonb;
begin
  if not public.owns_store(store_id) then raise exception 'Forbidden'; end if;
  if jsonb_typeof(items) is distinct from 'array' or discount is null
    or discount::text in ('NaN','Infinity','-Infinity') or discount<0
    then raise exception 'Invalid sale'; end if;
  if exists(select 1 from jsonb_array_elements(items) i
      join public.medicines m on m.id=(i->>'medicine_id')::uuid where m.rx_required)
    and (nullif(trim(rx_details->>'verified_by'),'') is null
      or nullif(trim(rx_details->>'reference'),'') is null)
    then raise exception 'Pharmacist prescription verification required'; end if;
  result=public.create_invoice_internal(store_id,items,payment_mode,customer,discount,rx_details);
  select jsonb_build_object('store',jsonb_build_object('name',s.name,'address',s.address,
    'phone',s.phone,'pharmacist_name',s.pharmacist_name,'licence_no',p.licence_no,'gstin',p.gstin),
    'items',(select jsonb_agg(to_jsonb(i)||jsonb_build_object('brand',m.brand,'pack_size',m.pack_size,
      'batch_no',b.batch_no,'expiry_date',b.expiry_date) order by i.id)
      from public.invoice_items i join public.medicines m on m.id=i.medicine_id
      join public.batches b on b.id=i.batch_id where i.invoice_id=(result->>'id')::uuid))
    into snapshot from public.stores s left join public.store_private p on p.store_id=s.id
    where s.id=create_invoice.store_id;
  update public.invoices set receipt=snapshot where id=(result->>'id')::uuid;
  return result||jsonb_build_object('receipt',snapshot);
end $$;

create function public.create_shop_invoice(store_id uuid,request_id uuid,items jsonb,
  payment_mode text,customer jsonb default null,discount numeric default 0,rx_details jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare previous public.shop_sale_requests; result jsonb; payload jsonb;
begin
  if not public.owns_store(store_id) then raise exception 'Forbidden'; end if;
  if request_id is null then raise exception 'Request ID required'; end if;
  perform public.lock_store(store_id);
  payload=jsonb_build_object('items',items,'payment_mode',payment_mode,'customer',customer,
    'discount',discount,'rx_details',rx_details);
  select * into previous from public.shop_sale_requests r
    where r.store_id=create_shop_invoice.store_id and r.request_id=create_shop_invoice.request_id;
  if found then
    if previous.payload<>payload then raise exception 'Request ID already used with different sale'; end if;
    return public.shop_invoice(store_id,previous.invoice_id);
  end if;
  result=public.create_invoice(store_id,items,payment_mode,customer,discount,rx_details);
  insert into public.shop_sale_requests values(store_id,request_id,(result->>'id')::uuid,payload);
  return result;
end $$;

create function public.shop_invoice(store_id uuid,invoice_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not public.owns_store(store_id) then raise exception 'Forbidden'; end if;
  select to_jsonb(i)||jsonb_build_object('items',(select jsonb_agg(to_jsonb(ii))
    from public.invoice_items ii where ii.invoice_id=i.id)) into result
    from public.invoices i where i.id=invoice_id and i.store_id=shop_invoice.store_id;
  if result is null then raise exception 'Invoice not found'; end if;
  return result;
end $$;

create function public.update_shop_deal(store_id uuid,deal_id uuid,medicine_id uuid,category text,
  discount_pct numeric,valid_from timestamptz,valid_to timestamptz)
returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.owns_store(store_id) then raise exception 'Forbidden'; end if;
  if (medicine_id is null)=(nullif(trim(category),'') is null)
    then raise exception 'Choose a medicine or category'; end if;
  update public.deals d set medicine_id=update_shop_deal.medicine_id,category=nullif(trim(update_shop_deal.category),''),
    discount_pct=update_shop_deal.discount_pct,valid_from=update_shop_deal.valid_from,valid_to=update_shop_deal.valid_to
    where d.id=deal_id and d.store_id=update_shop_deal.store_id;
  if not found then raise exception 'Deal not found'; end if;
  perform realtime.send(jsonb_build_object('store_id',store_id),'deals_changed','availability',false);
end $$;

-- Revoke default PUBLIC execute on every added SECURITY DEFINER entry point.
revoke all on function public.shop_catalog(text,uuid[]),public.shop_inventory(uuid),
  public.save_shop_profile(uuid,text,text,text,text,double precision,double precision,text,text,text,jsonb),
  public.create_invoice(uuid,jsonb,text,jsonb,numeric,jsonb),
  public.create_shop_invoice(uuid,uuid,jsonb,text,jsonb,numeric,jsonb),public.shop_invoice(uuid,uuid),
  public.update_shop_deal(uuid,uuid,uuid,text,numeric,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.shop_catalog(text,uuid[]),public.shop_inventory(uuid),
  public.save_shop_profile(uuid,text,text,text,text,double precision,double precision,text,text,text,jsonb),
  public.create_invoice(uuid,jsonb,text,jsonb,numeric,jsonb),
  public.create_shop_invoice(uuid,uuid,jsonb,text,jsonb,numeric,jsonb),public.shop_invoice(uuid,uuid),
  public.update_shop_deal(uuid,uuid,uuid,text,numeric,timestamptz,timestamptz) to authenticated;

-- Validate scalar inputs before PostgreSQL's numeric special values can reach the ledger.
create function public.validate_shop_batch() returns trigger language plpgsql set search_path='' as $$
begin
  if nullif(trim(new.batch_no),'') is null or
    new.mrp::text in ('NaN','Infinity','-Infinity') or
    new.purchase_price::text in ('NaN','Infinity','-Infinity') or
    new.selling_price::text in ('NaN','Infinity','-Infinity')
    then raise exception 'Invalid batch or price'; end if;
  return new;
end $$;
create trigger validate_shop_batch before insert or update on public.batches
  for each row execute function public.validate_shop_batch();
revoke all on function public.validate_shop_batch() from public,anon,authenticated;

create function public.shop_sales_summary(store_id uuid,date_from date,date_to date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not public.owns_store(store_id) then raise exception 'Forbidden'; end if;
  if date_from is null or date_to is null or date_from>date_to then raise exception 'Invalid date range'; end if;
  return (select jsonb_build_object('count',count(*),'total',coalesce(sum(i.total),0))
    from public.invoices i where i.store_id=shop_sales_summary.store_id
      and i.created_at >= (date_from::timestamp at time zone 'Asia/Kolkata')
      and i.created_at < ((date_to+1)::timestamp at time zone 'Asia/Kolkata'));
end $$;
revoke all on function public.shop_sales_summary(uuid,date,date) from public,anon,authenticated;
grant execute on function public.shop_sales_summary(uuid,date,date) to authenticated;

-- Hours extension preserves the public RPC shape and legacy {"open": boolean}.
-- P1 integration: weekly entries are Monday..Sunday, same-day intervals in IST.
create function public.shop_is_open(hours jsonb,at_time timestamptz default now())
returns boolean language plpgsql immutable set search_path='' as $$
declare local_time timestamp=at_time at time zone 'Asia/Kolkata'; day jsonb;
begin
  if jsonb_typeof(hours->'weekly')='array' and jsonb_array_length(hours->'weekly')=7 then
    day=hours->'weekly'->(extract(isodow from local_time)::integer-1);
    if (day->>'closed')::boolean then return false; end if;
    return local_time::time >= (day->>'from')::time and local_time::time < (day->>'to')::time;
  end if;
  return (hours->>'open')::boolean;
exception when others then return null;
end $$;
revoke all on function public.shop_is_open(jsonb,timestamptz) from public,anon,authenticated;
create or replace function public.nearby_stores(lat double precision,lng double precision,radius_km double precision)
returns setof public.store_public
language sql stable security definer set search_path='' as $$
  select s.id,s.name,s.address,s.phone,extensions.st_y(s.geog::extensions.geometry),
    extensions.st_x(s.geog::extensions.geometry),
    extensions.st_distance(s.geog,extensions.st_setsrid(extensions.st_makepoint($2,$1),4326)::extensions.geography)/1000,
    s.badges,s.source,s.pharmacist_name,s.verified,public.shop_is_open(s.hours,now())
  from public.stores s
  where extensions.st_dwithin(s.geog,extensions.st_setsrid(extensions.st_makepoint($2,$1),4326)::extensions.geography,
    greatest(0,least($3,100))*1000)
  order by 7,s.id
$$;
