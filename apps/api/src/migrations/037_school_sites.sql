-- CMP-003: a school site is a white-label site a school or district asked for and allow-lists on its own network.
-- It shows only all-ages games and turns off chat, community, user content, shopping and ads. It can only go live
-- with a recorded agreement reference (the school's request), so it is never a way around a school's filters.
ALTER TABLE tenants ADD COLUMN profile text NOT NULL DEFAULT 'standard' CHECK (profile IN ('standard','school'));
ALTER TABLE tenants ADD COLUMN agreement_ref text CHECK (agreement_ref IS NULL OR char_length(agreement_ref) BETWEEN 3 AND 120);
ALTER TABLE tenants ADD CONSTRAINT tenants_school_agreement CHECK (profile <> 'school' OR status <> 'active' OR agreement_ref IS NOT NULL);
ALTER TABLE tenants ADD CONSTRAINT tenants_school_no_ads CHECK (profile <> 'school' OR NOT ads);
