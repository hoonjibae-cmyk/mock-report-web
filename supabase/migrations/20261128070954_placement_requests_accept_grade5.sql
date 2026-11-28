-- Expand source exam grades only. Existing requests, keys and access rules are preserved.
begin;
alter table public.placement_requests drop constraint placement_requests_grade_check;
alter table public.placement_requests add constraint placement_requests_grade_check check (grade in ('초5','초6','중1','중2','중3','고1','고2','고3'));
commit;
