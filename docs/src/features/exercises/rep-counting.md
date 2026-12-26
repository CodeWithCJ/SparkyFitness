# Rep Counting (beta)

Your watch or your phone's camera counts the reps of a set and suggests the number. Nothing is logged until you accept or change it, and logging by hand works as before.

It is off until you turn on **Settings → Features → Rep counting**. The website and the app have their own switch.

## On the watch

Apple Watch and Wear OS count while a strength set is open. When the watch is fairly sure, the reps field reads **About reps**. Press **Done** to keep the number, or change it first. A number you typed is never replaced.

It needs at least 3 steady reps, and it cannot count movements where your wrist stays still, such as a leg press. When it is not sure, you see your planned reps as usual.

## With the phone camera

In an active workout, open the exercise menu and choose **Count reps with camera**. Prop the phone up so the moving joint is in view.

| Control              | What it does                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------- |
| Position check       | Says what to fix: more light, step back, turn slightly, only one person                           |
| **Start anyway**     | Starts counting although the check has not passed; check the number yourself                      |
| Switch camera        | Front or back camera                                                                              |
| Big number           | Reps so far. It pauses, and keeps the count, while you are out of the picture                     |
| **Continue with me** | Shown when someone else crossed the picture. It follows whoever is in view, so step back in first |
| Short reps           | Half movements, shown separately and not counted                                                  |
| **Finish set**       | Ends counting and shows the number to confirm, with depth and speed notes if you saved a guide    |
| **−** / **+**        | Correct the number                                                                                |
| **Review movement**  | A 3D figure repeating what you did                                                                |
| **Save set**         | Logs the set                                                                                      |

## Movement guide: teach your own movement

A guide tells the camera how **you** do an exercise. Open an exercise and choose **Movement guide**: on the phone pick a video to watch it back beside the figure, or record with the camera (body points only, no video), on the website upload one (up to 2 minutes and 500 MB). About 10 reps works best.

| Control                        | What it does                                                                                                |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Your video                     | A video you picked plays beside the figure, with the body points on it. Sets counted live are not recorded  |
| Timeline, **Play** / **Pause** | Move to a moment, then add or remove a rep there. On the phone **1×** also switches to half speed           |
| 3D figure                      | Repeats your movement; drag to turn it. It is an approximation, not a measurement                           |
| **Add rep** / **Remove rep**   | Fix the marks the counter found                                                                             |
| Joint, side, view              | Which joint moves, which side to watch and where you filmed from                                            |
| **Reps you did**               | Your own count; it should match the marks                                                                   |
| **Save as my guide**           | Saves the guide. It needs at least 5 clear reps                                                             |
| **Reset to default**           | Removes your saved guides for this exercise                                                                 |
| **Saved rep**                  | After saving, opening the guide again plays one rep of the figure on a loop. Drag to turn it                |
| **Export recording**           | Saves a file of body points, rep count and exercise name that you can share if you want to report a problem |

With no connection, a guide saved on the phone is kept there and uploads when your server can be reached. The website needs a connection.

## Privacy

The video is analysed on your phone or in your browser. It is never uploaded or kept. Only the small movement guide is saved on your server (a few numbers and the figure's body positions for one rep), and only you can read it. Please do not film other people.

## Limits

- Dim light, loose clothes, weight plates or a bench can hide joints and give a wrong number. Always check it.
- Very small movements, such as calf raises and shrugs, do not count well.
- Watch counting works without a guide; guides are used by the camera only.

## Third-party software

Body tracking uses [MediaPipe](https://github.com/google-ai-edge/mediapipe) Tasks Vision and its Pose Landmarker Full model (Google, Apache-2.0). Videos play with [expo-video](https://github.com/expo/expo) (MIT). The 3D figure is drawn with [three.js](https://github.com/mrdoob/three.js) (MIT), and on the phone with [expo-gl](https://github.com/expo/expo) (MIT).
