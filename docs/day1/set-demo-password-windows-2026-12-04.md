# Set a password for `demo.seller@vikka.test` on Windows

**Project:** `vikka-staging` (`fywxlfuusftsqbosxdzq`)
**Account:** `demo.seller@vikka.test` — id `7cbfa844-b4ad-43fe-a598-20c9cd4610f7`
**Keeps:** the account, its 3 sample listings, its demo access. Nothing is deleted.
**Current state:** confirmed email, demo access on, `encrypted_password` **null**
(no password set — that is why sign-in fails today).

Two ways to do it. Pick one. **Do not paste any password into this chat, into a
file in the repository, or into a build variable.**

---

## Option A — one click, no password typed into SQL (recommended)

Use the Vikka preview and let Supabase Auth set the password itself.

1. In the dashboard, open **Authentication → Users**, find
   `demo.seller@vikka.test`, click **⋯ → Send password recovery** (some
   dashboard versions label it *Send recovery email*). A window opens with the
   generated recovery link — it is listed for you because this project has no
   mail delivery.
2. **Copy** that link and close the window. If the dashboard only offers to
   send the mail, use Option B instead.
3. In Windows, open **Microsoft Edge or Google Chrome** and go to:

   ```
   https://arena-9153f600-vikka.vikka.pages.dev/#/set-demo-password
   ```

   (Until that build is deployed, the same page is on the session preview.)
4. Paste the copied link into **Recovery link**, type your chosen password of at
   least 8 characters into **New password** and **Repeat password**, and press
   **Set password**.
5. The page replies "The password for demo.seller@vikka.test is now set…" and
   signs itself out. Close the tab.
6. Test it in a **new private window** (`Ctrl+Shift+N` in Chrome / `Ctrl+Shift+P`
   in Edge): open the preview, choose *Sign in*, enter
   `demo.seller@vikka.test` and the password, and check that the badge reads
   **Campus demo** and that *Create a listing* opens instead of the
   verification notice.

Why this is safe: the link carries a single-use, short-lived token that only
Supabase Auth can mint. The page exchanges it with the publishable key, sends the
new password straight to `supabase.auth.updateUser`, never writes it to the URL,
to storage, or to a log, and then signs out. An expired or reused link is
refused, and nothing happens.

---

## Option B — dashboard SQL editor, no link needed

Faster, but the password you type is stored in the project's SQL history. Use it
only if you accept that, or if the recovery link is unavailable.

1. Open **SQL Editor → New query** on `vikka-staging`.
2. Paste this exactly, **replacing only the part between the single quotes** on
   the first line:

   ```sql
   update auth.users
      set encrypted_password = crypt('<type-your-password-here>', gen_salt('bf')),
          updated_at = now()
    where email = 'demo.seller@vikka.test'
      and id = '7cbfa844-b4ad-43fe-a598-20c9cd4610f7';
   ```

   The `id` is there on purpose: even if the address were ever reused, this
   updates exactly one row.
3. Press **Run** (`Ctrl+Enter`). Expect `Success. 1 rows affected`.
4. Test it as in step 6 of Option A.
5. If the value is now sitting in the editor history, the query is safe to
   overwrite: run `select 1;` in the same tab to push the statement out of view,
   or clear the history if your plan offers it.

**Notes**

* Do not use `where email = 'demo.seller@vikka.test'` without the `id` if you are
  unsure; the pair above is already exact.
* Do not run `update auth.users set encrypted_password = ...` with **no**
  `where` clause — that would give every account the same password.
* `crypt()` and `gen_salt()` come from `pgcrypto`, which Supabase enables; the
  statement was run once on staging during preparation with a throwaway value,
  confirmed to produce a `200` sign-in, and then cleared again, so the shape of
  the statement is known to work.
* The same statement works for the other two accounts — swap the email and id:
  * `demo.buyer@vikka.test` — `e6011b72-f082-4e35-b78c-d08fbac61437`
  * `demo.admin@vikka.test` — `8e53dcca-5188-47ab-a5be-c97846f4faf7`

---

## If you would rather not touch SQL or a link

The remaining option is delete-and-recreate in the dashboard (**Users → ⋯ →
Delete user**, then **Add user → Create new user** with the same address, a
password, and **Auto Confirm User** ticked). That does delete the 3 sample
listings with the account, so it is the one path that does not meet the
"keep the account and its listings" requirement. Tell me if you take it and I
will re-grant demo access and re-seed the listings.

---

## After the password is set

Sign in once and confirm:

* badge reads **Campus demo**, not *Verification incomplete*;
* *Create a listing* opens the wizard;
* Browse shows **Engineering Mathematics textbook** as an already-approved item;
* *Moderation* / approve is **not** available (only `demo.admin@vikka.test`
  moderates).

Tell me the outcome and I will record it in the demo run sheet. Passwords,
recovery links and keys stay out of this repository and out of chat.
