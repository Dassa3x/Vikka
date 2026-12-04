# Set `demo.seller@vikka.test`'s password with the Auth Admin API (Windows)

**What it does:** calls Supabase Auth Admin `PUT /auth/v1/admin/users/{id}` —
the same call as `supabase.auth.admin.updateUserById()` — sending **only** the
`password` field. Name, email, confirmation, role and listings are untouched,
because nothing else is in the request body.

**What it does not use:** no SQL, no recovery email, no Vikka page.

**Account:** `demo.seller@vikka.test` — id `7cbfa844-b4ad-43fe-a598-20c9cd4610f7`
**Project:** `vikka-staging` — `https://fywxlfuusftsqbosxdzq.supabase.co`

---

## Where to run it

1. Press **Win**, type `powershell`, and press **Enter** (Windows PowerShell).
   No administrator rights are needed. Windows Terminal is fine too.
2. Paste the whole block below at the prompt and press **Enter** once. The
   console accepts a multi-line paste; you will be asked for the key and the
   password at hidden prompts.
3. Nothing is saved to disk — no file in the project, no script file, no
   command history entry, because the secret parts are typed at prompts rather
   than on a command line.

Before you start: **Dashboard → Project Settings → API keys → `service_role`
→ Reveal → Copy.** It is a long `eyJ…` value (or `sb_secret_…`). Keep it on the
clipboard; the script asks for it at a hidden prompt. Do not paste it into chat
or into any file in the repository.

---

## The script

```powershell
# --- Vikka campus demo: set one demo account's password via the Auth Admin API ---
# Sends only { "password": ... } to PUT /auth/v1/admin/users/{id}.
# Name, email, role and listings are not touched.

$ErrorActionPreference = 'Stop'
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}

$ProjectUrl = 'https://fywxlfuusftsqbosxdzq.supabase.co'
$UserId     = '7cbfa844-b4ad-43fe-a598-20c9cd4610f7'
$UserEmail  = 'demo.seller@vikka.test'

function Read-Secret {
    param([string]$Prompt)
    $secure = Read-Host -AsSecureString -Prompt $Prompt
    if ($null -eq $secure -or $secure.Length -eq 0) { throw "Nothing was entered for: $Prompt" }
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

function Get-ErrorBody {
    param($ErrorRecord)
    try {
        $response = $ErrorRecord.Exception.Response
        if ($null -eq $response) { return "(no response body)" }
        $stream = $response.GetResponseStream()
        if ($null -eq $stream) { return "(no response body)" }
        $reader = New-Object System.IO.StreamReader($stream)
        $text = $reader.ReadToEnd()
        $reader.Dispose()
        return $text
    } catch { return "(could not read the error body)" }
}

$AdminKey = $null; $Password = $null; $Confirm = $null
try {
    Write-Host ''
    Write-Host 'This changes the password of one demo account on vikka-staging.' -ForegroundColor Cyan
    Write-Host 'Both inputs are hidden and are held in memory only.' -ForegroundColor Cyan
    Write-Host ''

    $AdminKey = Read-Secret 'Paste the vikka-staging service_role key (hidden)'
    $Password = Read-Secret 'New password for demo.seller@vikka.test (hidden)'
    $Confirm  = Read-Secret 'Repeat the new password (hidden)'

    if ($AdminKey -like 'sb_publishable_*' -or $AdminKey.Length -lt 40) {
        throw 'That does not look like a service_role key. It starts with sb_publishable_ or is too short. Nothing was changed.'
    }
    if ($Password.Length -lt 8) {
        throw 'Use at least 8 characters. Nothing was changed.'
    }
    if ($Password -ne $Confirm) {
        throw 'The two passwords did not match. Nothing was changed.'
    }

    $Headers = @{
        apikey        = $AdminKey
        Authorization = "Bearer $AdminKey"
        'Content-Type' = 'application/json'
    }

    # 1. Confirm we are looking at the right account before changing anything.
    Write-Host ''
    Write-Host 'Checking the account...' -ForegroundColor Cyan
    $user = Invoke-RestMethod -Method Get -Uri "$ProjectUrl/auth/v1/admin/users/$UserId" -Headers $Headers

    if ($user.email -ne $UserEmail) {
        throw "That user id belongs to '$($user.email)', not '$UserEmail'. Nothing was changed."
    }
    Write-Host ("  found {0}  (confirmed: {1}, role: {2})" -f $user.email, [bool]$user.email_confirmed_at, $user.role) -ForegroundColor Green

    # 2. The only change: the password.
    Write-Host 'Setting the password...' -ForegroundColor Cyan
    $body = @{ password = $Password } | ConvertTo-Json -Compress
    $updated = Invoke-RestMethod -Method Put -Uri "$ProjectUrl/auth/v1/admin/users/$UserId" `
                                 -Headers $Headers -Body $body
    Write-Host ("  saved. email still {0}, role still {1}" -f $updated.email, $updated.role) -ForegroundColor Green

    # 3. Prove it: sign in with the new password, using the publishable key
    #    so the check is the same one the browser makes.
    Write-Host 'Signing in once to prove the password works...' -ForegroundColor Cyan
    $publishable = 'sb_publishable_vKoHtikowlEg0TfyLq1t9A_vZyqldm6'
    $loginBody = @{ email = $UserEmail; password = $Password } | ConvertTo-Json -Compress
    $session = Invoke-RestMethod -Method Post -Uri "$ProjectUrl/auth/v1/token?grant_type=password" `
                                 -Headers @{ apikey = $publishable; 'Content-Type' = 'application/json' } -Body $loginBody

    if ([string]::IsNullOrEmpty($session.access_token)) {
        throw 'The password was saved but the sign-in check returned no session. Sign in from the app to confirm.'
    }

    Write-Host ''
    Write-Host 'DONE. The password is set and a sign-in with it returned a session.' -ForegroundColor Green
    Write-Host "Sign in at https://arena-9153f600-vikka.vikka.pages.dev with $UserEmail ." -ForegroundColor Green
    Write-Host 'The badge should read "Campus demo", and Create a listing should open.' -ForegroundColor Green
}
catch {
    Write-Host ''
    Write-Host "FAILED: $($_.Exception.Message)" -ForegroundColor Red
    $details = Get-ErrorBody $_
    if ($details -ne '(no response body)' -and $details -ne '(could not read the error body)') {
        Write-Host "Server said: $details" -ForegroundColor DarkYellow
    }
    Write-Host 'The account itself was not deleted; if the call failed, nothing changed.' -ForegroundColor Yellow
    exit 1
}
finally {
    # Drop the secrets as soon as the run ends.
    Remove-Variable AdminKey, Password, Confirm, Headers, body, loginBody, session -ErrorAction SilentlyContinue
    [System.GC]::Collect()
    Clear-Host
    Write-Host 'Finished. Press Up-arrow only if you want to see the command, never the secrets.' -ForegroundColor DarkGray
}
```

---

## What you should see

```
Checking the account...
  found demo.seller@vikka.test  (confirmed: True, role: authenticated)
Setting the password...
  saved. email still demo.seller@vikka.test, role still authenticated
Signing in once to prove the password works...
DONE. The password is set and a sign-in with it returned a session.
```

Failures are explicit and change nothing:

| Message | Meaning |
| --- | --- |
| `That does not look like a service_role key` | you pasted the publishable/anon key, or a truncated value |
| `That user id belongs to '…'` | the id does not match the demo seller — stop and tell me |
| `FAILED: Response status code does not indicate success: 401` | the key is wrong, revoked, or from another project |
| `FAILED: … 404` | the user id is not in this project |
| `The two passwords did not match` | re-run; nothing was sent |

---

## What stays the same

Only `password` is in the request body, so:

* the account keeps its id, email and `email_confirmed_at`;
* `user_roles` is never touched — the seller stays an ordinary buyer/seller,
  and only `demo.admin@vikka.test` has `admin`;
* `public.vikka_demo_accounts` is never touched, so demo access stays on;
* all 3 sample listings stay, since they belong to the unchanged user id.

Set `demo.buyer` and `demo.admin` the same way by changing `$UserId` and
`$UserEmail` at the top:

* `demo.buyer@vikka.test` — `e6011b72-f082-4e35-b78c-d08fbac61437`
* `demo.admin@vikka.test` — `8e53dcca-5188-47ab-a5be-c97846f4faf7`

---

## Honest note on verification

I could not run this exact `PUT` from my side: this sandbox has no outbound
access to the Supabase host, and the database HTTP bridge only issues GET/POST
(it returned `405` for a `POST` to the update endpoint, which is expected — the
route is `PUT`). That is why the script ends with a real sign-in: if the password
had not been saved, the final step fails loudly instead of reporting success.
