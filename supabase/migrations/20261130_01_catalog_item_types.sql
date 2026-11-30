-- Item tags: what each catalogue product is (task chair, L-shaped desk, double bed ...),
-- from server/utils/itemTypes.js, so a BOQ line is only matched to products of its own
-- item type. item_tag_source says who set the tag: 'rules' (the tagger), 'visual'
-- (checked against the product's picture) or 'manual'; re-tagging only touches 'rules'.
-- Applied on 2026-11-30 together with the first tagging of all 2,948 products by the rules;
-- retagCatalogProducts (server/utils/catalogItemTags.js) keeps the rules' tags current.

alter table public.catalog_products
  add column if not exists item_type text,
  add column if not exists item_shape text,
  add column if not exists item_seats numeric(4,1),
  add column if not exists item_tag_source text;

create index if not exists idx_catalog_products_item_type on public.catalog_products (item_type);

-- Same search as before, plus an item-type filter and the tags in the result.
drop function if exists public.match_products_hybrid(extensions.vector, text, text, text, text[], integer);

create function public.match_products_hybrid(
  query_embedding extensions.vector default null,
  query_text text default '',
  filter_tier text default null,
  filter_archetype text default null,
  filter_brand_slugs text[] default null,
  match_count integer default 8,
  filter_item_types text[] default null
)
returns table(
  product_id uuid, brand_name text, brand_slug text, brand_tier text, brand_logo text,
  model text, family text, main_category text, sub_category text, archetype text, description text, dimensions_mm text,
  price numeric, currency text, price_source text, image_url text, official_url text, verified boolean,
  cosine_sim double precision, fts_rank double precision, hybrid_score double precision,
  item_type text, item_shape text, item_seats numeric
)
language sql
stable
set search_path to 'public', 'extensions'
as $function$
  with q as (
    select nullif(trim(coalesce(query_text, '')), '') as qt
  ),
  candidates as (
    select
      p.id as product_id,
      b.name as brand_name,
      b.slug as brand_slug,
      b.budget_tier as brand_tier,
      b.logo_url as brand_logo,
      p.model,
      p.family,
      p.main_category,
      p.sub_category,
      p.archetype,
      p.description,
      p.dimensions_mm,
      p.price,
      p.currency,
      p.price_source,
      p.image_url,
      p.official_url,
      p.verified,
      p.item_type,
      p.item_shape,
      p.item_seats,
      (p.embedding is not null) as has_embedding,
      case when p.embedding is not null and query_embedding is not null
           then greatest(0.0::double precision, (1.0 - (p.embedding <=> query_embedding))::double precision)
           else 0.0::double precision end as cosine_sim,
      case when q.qt is not null
           then ts_rank_cd(p.tsv, websearch_to_tsquery('english', q.qt))::double precision
           else 0.0::double precision end as fts_rank,
      case when q.qt is not null
           then similarity(p.model_normalized, lower(q.qt))::double precision
           else 0.0::double precision end as trgm_sim
    from public.catalog_products p
    join public.catalog_brands b on b.id = p.brand_id
    cross join q
    where b.status = 'verified'
      and (filter_tier is null or b.budget_tier = filter_tier)
      and (filter_archetype is null or p.archetype = filter_archetype)
      and (filter_brand_slugs is null or cardinality(filter_brand_slugs) = 0 or b.slug = any(filter_brand_slugs))
      and (filter_item_types is null or cardinality(filter_item_types) = 0 or p.item_type = any(filter_item_types))
  )
  select
    product_id, brand_name, brand_slug, brand_tier, brand_logo,
    model, family, main_category, sub_category, archetype, description, dimensions_mm,
    price, currency, price_source, image_url, official_url, verified,
    cosine_sim::double precision,
    fts_rank::double precision,
    (
      case when query_embedding is not null and has_embedding
        then (0.60 * cosine_sim + 0.25 * least(1.0::double precision, fts_rank + trgm_sim) + 0.15 * case when verified then 1.0 else 0.2 end)
        else (0.75 * least(1.0::double precision, fts_rank * 2.0 + trgm_sim) + 0.25 * case when verified then 1.0 else 0.2 end)
      end
    )::double precision as hybrid_score,
    item_type, item_shape, item_seats
  from candidates
  order by hybrid_score desc, verified desc, price desc
  limit greatest(1, least(match_count, 50));
$function$;

grant execute on function public.match_products_hybrid(extensions.vector, text, text, text, text[], integer, text[]) to anon, authenticated, service_role;
