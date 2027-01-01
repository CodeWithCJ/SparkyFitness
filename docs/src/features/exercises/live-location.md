# Live Location

Share a private link before a walk, run or ride you record on your phone. Whoever has the link sees where you are until you finish.

**This is not an emergency service.** Nobody is alerted if you stop moving or your phone loses signal. The page shows how old the position is, and never says that you are safe.

![The live location page](/screenshots/exercises/cards/live-location.png)

1. In the mobile app, tap **Add** → **Record Activity** and switch on **Share live location**. It is off every time.
2. Choose how long the link may work, then tap **Make the link and share it**. Send it with any app on your phone.
3. Tap **Start**. A **Sharing your live location** card stays on the screen while you record.

| Control | What it does |
| --- | --- |
| **2 h**, **4 h**, **8 h** | The longest the link works, even if you forget to finish. 4 h is the default |
| **Show the path so far** | Also shows where you have been. Off by default. Everything within 200 m of your start is left out |
| **Make the link and share it** | Makes a new link and opens the share sheet. If you tap **Start** first, the link is made then |
| **Share link** | Opens the share sheet again for the same link |
| **Open the link myself** | Opens the page, so you can see what others see |
| **Stop sharing** | Ends the link. Recording goes on. The phone has to reach the server for this to take effect |

**What is sent.** Your newest position about every 15 seconds while you move, whether you are paused, the time and the distance. No name, heart rate or earlier activities. Without signal nothing is sent, and those positions are not sent later. Recording is not affected.

**What is kept.** Only the newest position, and the path if you chose to show it. Both are erased when you finish, stop sharing, or reach the time limit. If the phone cannot reach the server when you stop or finish, it tries again every 30 seconds, and until one attempt works, or the time limit passes, people with the link can still see the last position.

**Who can see it.** Anyone who has the link, without an account, so send it only to people you trust. Every recording gets a new link. The background map comes from OpenStreetMap, so its servers see roughly which area is being viewed, from the viewer's address.

**If others cannot open it.** Your server needs an address that works outside your home. The app warns you when the link uses a home network address, but it cannot check that others can reach it: turn off Wi-Fi and tap **Open the link myself**. To expose only this page, see [Reverse Proxy](/administration/reverse-proxy#exposing-only-the-live-location-page).

**For administrators.** The feature is on by default. Turn it off for everyone in **Admin → Live location sharing**, which also stops the links that exist.

It works for recordings made with the phone's GPS, not for ones made on a watch alone or on a treadmill.
