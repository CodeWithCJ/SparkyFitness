# Following a Route on Apple Watch

![The exercise card on the Diary](/screenshots/diary/cards/exercise.png)

An Apple Watch can follow one of your [saved routes](/features/exercises/route-generation) on an outdoor walk or run. It shows the line, the next turn and the distance left, and buzzes when you leave the route. It needs an iPhone with a paired watch; there is no Wear OS version.

## Start a route

1. Open **Library → Routes** and tap a route.
2. Press **Start on watch**.
3. Choose **Run** or **Walk**.

The watch opens an outdoor workout that follows the route, and the phone shows the live view of the run. The route travels with the start request, so nothing has to be set up first.

You can also start on the watch: choose **Watch GPS**, an outdoor walk or run, then a route under **Route**. Indoor runs and rides offer no routes, because there is no GPS to follow a line with.

## Keep routes on the watch

**Send to watch** puts a copy in the watch's own library, so you can run it without the phone. Then open **Cardio** on the watch and pick the route under **Routes**.

| Detail | Value |
| --- | --- |
| Routes on the watch | Up to 10. A full watch turns a new one away; remove one with **Remove from watch** |
| Route state | **Sent. Waiting for your watch to confirm.**, **On your watch**, or **Out of date, send again**. After you edit a route, the watch keeps the old copy until you send it again |
| Points per route | At most 2,000. A longer one is thinned, keeping its shape and turns |

Deleting a route on the phone removes it from the watch; if you are running it at the time, it goes when the run ends. Routes reach the watch when it is next in range.

## During the run

**The main page** shows the next turn and the distance to it under the clock. It turns red when you are off the route.

**The route page**, one swipe up, shows Apple Maps turned so the way ahead points up. The route ahead is cyan, the part behind is grey, and the next turn has its arrow. The map is pulled back far enough to keep the next turn on screen.

**The overview page** shows the whole route, north up, with your dot on it.

- **Turns:** a buzz about 50 m before, and with voice cues on, "In 50 m, turn left". A GPX track without instructions gets them worked out from its shape.
- **Off route:** more than 40 m from the line for 6 seconds buzzes and says so. Getting back on the line buzzes again. A fix worse than 50 m accuracy is ignored.
- **Finish:** within 25 m of the end the watch says you reached it.

## If it does not work

The route card says **Out of date, send again**. Press **Send to watch** to copy the route again; the watch keeps the old copy until you do.

The maps are Apple Maps, and the watch asks Apple for the tiles on screen. SparkyFitness has no map server and sends no position anywhere. Without a signal the map is blank and the route still draws. Punches and voice pause with the run, and following a route uses the run's own GPS.

## Send a route to a Garmin watch

If your Garmin account is linked, open a saved route and press **Send to Garmin**. Sparky creates a private course on your Garmin account. That does not put it on a watch by itself: in Garmin Connect, open the course, choose **Send to Device**, pick your watch, then sync the watch.

- If a send says it failed, check Garmin Connect before sending again: the course may have been created even though Sparky did not get the answer.
- Sending again creates another course. Sparky does not track or delete courses on Garmin, so remove old ones in Garmin Connect.
- Distance and climb are measured again from the route's points, so they can differ slightly from the numbers Sparky shows.
- Garmin does not document its course format. If a send fails or the course looks wrong on the watch, tell us which watch you use.

Next step: [Exercise Diary](/features/diary/exercise) to carry on from here.
