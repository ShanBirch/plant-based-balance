-- Private binary assets provisioned by the coach via the Storage API.
-- No client write grants. Object names are <recipient UUID>/<year>.bin.
insert into storage.buckets(id,name,public,allowed_mime_types,file_size_limit)
values ('private-year-reviews','private-year-reviews',false,array['application/octet-stream'],16777216)
on conflict (id) do nothing;

create policy "Recipients can read their own year reviews"
on storage.objects for select to authenticated
using (bucket_id = 'private-year-reviews'
    and (select auth.uid())::text = (storage.foldername(name))[1]
    and name ~ '^[0-9a-f-]+/[0-9]{4}[.]bin$');
