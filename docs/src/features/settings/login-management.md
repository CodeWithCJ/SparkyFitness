# Account Security

![The Account Security section](/screenshots/settings/account-security.png)

Change your email, your password, your passkeys and your second factor. All of it is under **Settings → Profile & Account → Account Security**.

## Change your password

1. Open **Settings → Profile & Account → Account Security**.
2. Type your current password in **Current Password**.
3. Type the new one in **New Password** and again in **Confirm New Password**.
4. Press **Update Password**.

A message then says your password was changed, and the boxes empty.

Resetting a forgotten password through the email link also signs you out of every other device. API keys keep working.

## Email and password

| Control | What it does |
| --- | --- |
| Current Email | Shows the address you sign in with |
| Update Email | Saves a new address. It needs your current password, unless you sign in with SSO |
| Current Password | Confirms who you are before a change |
| New Password, Confirm New Password | At least 8 characters. Both must match |
| Update Password | Saves the new password |

## Passkeys

A passkey signs you in with your fingerprint, face or a security key, and no password.

| Control | What it does |
| --- | --- |
| Add Passkey | Asks you to sign in again, then opens your device's passkey prompt |
| Passkey Name | An optional label, such as "Work laptop" |
| Your Registered Passkeys | Each passkey with the date it was added, and a button to remove it |

Adding a passkey needs a sign-in from the last 24 hours. With no passkey yet, the list says so.

## Multi-factor authentication

Two methods, each switched on its own:

| Method | How it works |
| --- | --- |
| Authenticator App (TOTP) | Scan the QR code, then enter the 6-digit code to verify |
| Email Code MFA | Sends a 6-digit code to your email at sign-in |

**Disable** turns a method off. Both ask for your password first; leave it blank when you sign in with SSO.

If your admin requires two-step sign-in, a setup page with these methods opens after you sign in. Save the recovery codes it shows, then press **Continue**. The mobile app has the same setup screen: it opens your authenticator app for you. Email codes are offered only when the server can send email.

## Recovery codes

When you turn on a method, save the recovery codes. They are the way back in if you lose your authenticator or your email. **Generate New Recovery Codes** replaces them, and the old set stops working. They are shown once.

## If you cannot sign in

An admin can reset a password or clear MFA from **Admin → Users**. Someone you share your diary with through [Family & Friends Sharing](/features/family-friends-sharing) never gets your password or these settings.

If it does not work, **Update Password** refuses the change: the two new boxes must match and hold at least 8 characters.

Next step: [Preferences](/features/settings/preferences) to carry on from here.
