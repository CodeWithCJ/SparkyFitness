# User Management

![The User Management list with its search box and row buttons](/screenshots/settings/admin/users.png)

Every account on the server, with the tools to reset it, disable it or delete it. It is the place to go when someone cannot sign in.

## Use

1. Open **Admin**, then **User Management**.
2. Type a name or an email in **Search users...** to find one row.
3. Use a row button, or tick rows and use the buttons above the list for several accounts at once.

| Column | What it shows |
| --- | --- |
| Full Name | The name the person set. The pencil changes it |
| Email | The sign-in address |
| Admin | The account has the **Admin** tab |
| Active | On: the person can sign in. Off: the account is disabled and everything is kept |
| Created At / Last Login | When the account was made, and when it last signed in |
| TOTP / Email MFA | Whether a second factor is set |
| Actions | The row buttons below |

| Row button | Effect |
| --- | --- |
| Reset Password | Emails a password reset link. The server needs email (SMTP) set up |
| Reset MFA | Removes the second factor, so the person signs in with a password only next time |
| Reset sample data | Demo mode only. Clears the account's records, then writes a fresh four-month (120-day) sample set |
| Remove sample data | Demo mode only. Deletes the account's records and keeps the account |
| Delete | Removes the account and all its data. There is no undo |

| Above the list | Effect |
| --- | --- |
| Invite someone by email | The person sets their own name and password. The link lasts 7 days and works once. Without email set up, copy the link and send it yourself. It works even when sign-up is turned off |
| Revoke | Cancels an invite that has not been used |

## Invite someone

Invites need email and password sign-in to be on, both when you send one and when the person accepts it.

1. Type their address in **Invite someone by email** and press **Invite**, then enter your password. With single sign-on or a passkey and no password, leave it empty; you need to have signed in within the last 15 minutes.
2. Without email set up, press **Copy** and send the link yourself.
3. They open it, type their **Name** and a **Password**, and press **Create account**.

![The page an invite link opens](/screenshots/settings/invite-accept.png)

A used, revoked or expired link says it is not valid any more.

## Passwords and history

Inviting, deleting, changing a role and resetting MFA ask for your password again. With single sign-on, sign in again if more than 15 minutes have passed. The person can see these actions in their [account history](/features/account-recovery#account-history).

A **Child account** badge marks an account that parents manage. An admin cannot view or manage its data, and it cannot be made an admin. The **Allow new child accounts** switch on the Admin page is off by default. Turning it off again stops new child accounts and new parents; existing child accounts and their parents keep working.

The two sample-data buttons show only while the server runs in demo mode (`SPARKY_FITNESS_DEMO_MODE=true`). On any other server the routes refuse the request, because they rewrite a whole account.

The bulk buttons are **Reset sample data**, **Remove sample data**, **Reset Password**, **Reset MFA**, **Disable**, **Enable**, **Delete** and **Clear**. The sample-data buttons show in demo mode only. Each button asks for a confirmation that names the number of accounts.

**Admin** and **Active** ask for a confirmation before they change. Removing the **Admin** role from your own account takes the **Admin** tab away at once, so keep a second admin.

The only admin is locked out of MFA? Make a temporary admin with `SPARKY_FITNESS_ADMIN_EMAIL`, then reset the first account. The steps are in [the FAQ](/faq).

If it does not work, the person still cannot sign in after **Reset Password**. Check that **Active** is on, and that the reset email reached them.

Next step: [Login and Sign-In Methods](/features/settings/admin/login) to change how everyone signs in.
