# Rep Counting (beta)

Your watch or your phone's camera counts the reps of a set and suggests the number. Nothing is logged until you accept or change it, and logging by hand works as before.

It is off until you turn on **Settings → Features → Rep counting**. The website and the app have their own switch.

## On the watch

Apple Watch and Wear OS count while a strength set is open. While it listens, the reps field reads **Counting**. When the watch is fairly sure, it reads **About reps** with its number. Press **Done** to keep the number, or change it first. A number you typed is never replaced.

The phone shows the same number on the current set as **Watch: about … reps** while the watch is in reach. In guided mode with voice on, it says once that your watch will suggest your reps.

Get into position, stand still for about 5 seconds, then start: movement before that pause is not counted once your reps are picked up. Pausing for more than about 4 seconds in the middle of a set starts the count again, so check the number. Each set is counted on its own.

Slow, gentle, sideways or held movements, as in many physiotherapy exercises, may be miscounted or not counted at all. The watch has mainly been tried on squats.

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
| **Review movement**  | Your reps on a timeline, to fix the count                                                         |
| **Save set**         | Logs the set                                                                                      |

The big dots are your joints: **blue** marks the joint being counted and **green** the others. The website shows the same dots on your video.

## Movement guide: teach your own movement

A guide tells the camera how **you** do an exercise. Open an exercise and choose **Movement guide**: on the phone pick a video to watch it back with the body points on it, or record with the camera (body points only, no video), on the website upload one (up to 2 minutes and 500 MB). About 10 reps works best.

![Movement guide with a saved guide](/screenshots/exercises/cards/movement-guide.png)

| Control                      | What it does                                                                                                |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Your video                   | A video you picked plays with the body points on it. Sets counted live are not recorded                     |
| **We counted … reps**        | What the counter found. If it is right, save                                                                |
| **Reps you did**             | Your own count; it should match the marks                                                                   |
| **Adjust**                   | Opens the timeline and the settings below. It opens by itself when your count differs                       |
| Timeline                     | Move to a moment, then add or remove a rep there. On the phone **1×** also switches to half speed           |
| **Add rep** / **Remove rep** | Fix the marks the counter found                                                                             |
| Joint, side, view            | Which joint moves, which side to watch and where you filmed from                                            |
| **Save as my guide**         | Saves the guide. It needs at least 5 clear reps                                                             |
| **Reset to default**         | Removes your saved guides for this exercise                                                                 |
| **Saved guide**              | Opening the guide again shows the reps it learned from, the joint and the view                              |
| **Export recording**         | Saves a file of body points, rep count and exercise name that you can share if you want to report a problem |

With no connection, a guide saved on the phone is kept there and uploads when your server can be reached. The website needs a connection.

## Privacy

The video is analysed on your phone or in your browser. It is never uploaded or kept. Only the small movement guide is saved on your server (a few numbers, such as the joint and how far it moves), and only you can read it. Please do not film other people.

## Limits

- Dim light, loose clothes, weight plates or a bench can hide joints and give a wrong number. Always check it.
- Very small movements, such as calf raises and shrugs, do not count well.
- Watch counting works without a guide; guides are used by the camera only.

## Third-party software

Body tracking uses [MediaPipe](https://github.com/google-ai-edge/mediapipe) Tasks Vision and its Pose Landmarker Full model (Google, Apache-2.0). Videos play with [expo-video](https://github.com/expo/expo) (MIT).
