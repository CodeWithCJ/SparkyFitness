# Account Recovery and History

Ways back into your account without depending on an admin, and a record of who acted on it. Open **Settings → Profile & Account**.

## Recovery codes

Under **Account Security**, press **Create new codes**. Ten codes are shown once; keep them somewhere safe. You have one set, and each code works once:

![Recovery codes and trusted contacts in Account Security](/screenshots/settings/cards/recovery.png)

| Use                     | How                                                                                           |
| ----------------------- | --------------------------------------------------------------------------------------------- |
| Lost your authenticator | Sign in with your password, then enter a code on the **Recovery Code** tab                    |
| Forgot your password    | Open **Forgot password**, press **I have a recovery code**, and enter your email and the code |

![The recovery code form on the Forgot password page](/screenshots/settings/recovery-code.png)

Resetting a password with a code cancels all your other codes, so a found list cannot also get past two-step sign-in. Create new ones afterwards. If you lose both your password and your authenticator, an admin has to reset two-step sign-in.

## Trusted contact

Set up to three under **Account Security**. Any one of them can start a reset. Adding a contact, confirming one or changing the waiting period asks for your password.

The person you ask presses **Accept** on their **Settings** page:

![Requests to be a parent or a trusted contact](/screenshots/settings/cards/requests.png)

When they start a reset, you see this on every page:

![The reset warning with Cancel the reset](/screenshots/settings/cards/reset-banner.png)

The contact follows it under **People who trust you**:

![A contact waiting for the reset link](/screenshots/settings/cards/recovery-contact-view.png)

| Control          | Effect                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------- |
| Ask them         | Asks someone to be your contact, up to three. They need an account here and have to accept  |
| Confirm          | Shown when their email is not verified. Nothing starts until you confirm it was really them |
| Waiting period   | 3, 7 or 14 days before they get a reset link. You can change it later                       |
| Remove           | Ends the arrangement                                                                        |
| Start a reset    | Shown to the contact. You see a banner, and get an email if the server has email            |
| Cancel the reset | Stops it at any time until the contact takes the link, on the web or in the app             |
| Get the link     | Shown to the contact after the wait, for 14 days. The link works once, for 24 hours         |

On a [child account](/features/child-accounts), recovery codes work only at the two-step screen and there is no trusted contact: a parent resets the password.

Recovery codes and trusted contacts need email and password sign-in to be turned on by the admin.

A trusted contact could take over your account, so choose someone you trust completely. A coach is a poor choice. They never see your data this way.

## Account history

Open **Settings → Profile & Account → Account History**. It shows your newest 200 events from the last 12 months: admin actions, parent actions, sharing changes, recovery events, and who opened your account. Each row says what happened, who did it and when.

![The Account History card](/screenshots/settings/cards/account-history.png)

Whoever runs the server can always read the database and its backups. These controls limit what people can do through the app.
