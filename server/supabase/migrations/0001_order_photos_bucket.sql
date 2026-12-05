-- Private bucket for buyers' photos. No storage policies are added on
-- purpose: with none, the public (anon) key can neither read nor list it.
-- Only the order-photo function, using the service-role key, signs links.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'order-photos',
  'order-photos',
  false,
  26214400, -- 25 MB, same as MAX_BYTES in the function
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/gif']
)
on conflict (id) do nothing;
