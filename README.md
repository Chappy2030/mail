# ChappyMail

One inbox for all your email accounts (Gmail, Yahoo, iCloud, Outlook, or any IMAP account), plus clean-up tools.
Lives at **https://mail.chappy.fish** — sign in with your Money Thing account.

## How it works
- The page (this repo's root) is served by GitHub Pages.
- Browsers can't talk to mail servers, so the Supabase edge function `mail` (`supabase/functions/mail/index.ts`)
  logs in to each account over IMAP (port 993) and SMTP (port 465) for you.
- App passwords are stored encrypted in Supabase Vault. Only the edge function can decrypt them, and only for the
  signed-in owner (with 2-step verification if it's turned on). Only users listed in `mail_allowed` can use it.
- Supabase blocks outgoing port 587, so accounts whose provider only sends on 587 (iCloud, Outlook) can read and
  clean up but not send.

## Features
- Combined inbox or one account's folders; search, read, reply, reply all, forward, send.
- Archive, delete, spam, star, read/unread — one at a time or several selected.
- Pictures in emails are hidden until you click "Show pictures" (stops tracking pixels). Email scripts never run.
- **Clean up**: ranks who fills your inbox and lets you unsubscribe or archive/delete/mark read everything from a sender.
- Keys: `j`/`k`, `e` archive, `#` delete, `r` reply, `a` reply all, `f` forward, `c` compose, `/` search.

## Setup (already done once)
1. Run `supabase/schema.sql` in the Supabase SQL editor, then allow your user in `public.mail_allowed`.
2. Deploy `supabase/functions/mail/index.ts` as an edge function named `mail`.
3. DNS: `mail` CNAME → `chappy2030.github.io` at Porkbun; GitHub Pages serves `main` at the root with the `CNAME` file.
