-- Demo churches (DEMO-CHURCH), made by the platform owner at the church account
-- (cont.sanctuaryvoice.com) and created here on the first sign-in of one of its people.
--   admins.demo_until            the demo's last day (YYYY-MM-DD, Europe/Oslo), from the
--                                `church_info` claim, refreshed at every sign-in and token
--                                refresh; NULL = not a demo (every existing church). After
--                                that day nobody of the church signs in ("Demo încheiat").
--   admins.created_from_account  1 = created here from `church_info` (lib/account/members.js);
--                                only in such a church a person the account names `admin`
--                                becomes its owner. Existing churches: 0, unchanged.
ALTER TABLE admins ADD COLUMN demo_until TEXT;
ALTER TABLE admins ADD COLUMN created_from_account INTEGER NOT NULL DEFAULT 0;
