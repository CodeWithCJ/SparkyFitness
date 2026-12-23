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
| Reset Password | Sends a password reset link |
| Reset MFA | Removes the second factor, so the person signs in with a password only next time |
| Reset sample data | Demo mode only. Clears the account's records, then writes a fresh four-month (120-day) sample set |
| Remove sample data | Demo mode only. Deletes the account's records and keeps the account |
| Delete | Removes the account and all its data. There is no undo |

The two sample-data buttons show only while the server runs in demo mode (`SPARKY_FITNESS_DEMO_MODE=true`). On any other server the routes refuse the request, because they rewrite a whole account.

The bulk buttons are **Reset sample data**, **Remove sample data**, **Reset Password**, **Reset MFA**, **Disable**, **Enable**, **Delete** and **Clear**. The sample-data buttons show in demo mode only. Each button asks for a confirmation that names the number of accounts.

**Admin** and **Active** ask for a confirmation before they change. Removing the **Admin** role from your own account takes the **Admin** tab away at once, so keep a second admin.

The only admin is locked out of MFA? Make a temporary admin with `SPARKY_FITNESS_ADMIN_EMAIL`, then reset the first account. The steps are in [the FAQ](/faq).

If it does not work, the person still cannot sign in after **Reset Password**. Check that **Active** is on, and that the reset email reached them.

Next step: [Login and Sign-In Methods](/features/settings/admin/login) to change how everyone signs in.
