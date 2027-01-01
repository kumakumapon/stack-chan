# Companion Mode

The standard M5StackChan CoreS3 build and WASM simulator share Companion behavior. Boot shows the face and requests a greeting after 800 ms. The greeting is skipped while another activity owns the robot. Quiet idle reactions run every 30–90 seconds, avoid repeating the previous reaction, and yield to conversations, MODs, mini apps, audio, and active reactions/performances. Head touches support petting and personal rhythms; a face tap interrupts a speaking/recognizing Gateway response, otherwise starts/stops a configured conversation or triggers a standalone greeting/cheer.

The drawer groups conversation controls, play (greeting, song, dance, cheer, rock-paper-scissors), settings, and diagnostics. Existing camera, servo, LED, tone, and recording diagnostics remain available.

## Cuddle mode and rocking to sleep

**遊ぶ → 抱っこモード** toggles automatic detection on IMU-equipped hosts. It defaults to on. Only the toggle is saved with touch preferences. No movement history or sleep state is persisted.

1. Start upright for at least half a second, then cradle the robot with a moderate left or right tilt (about 20–35 degrees) for at least 0.7 seconds. A gentle expression marks pickup.
2. Rock left and right, changing sides four times, about 0.4–1.8 seconds apart. The eyes stay closed until a head touch, another activity, or set-down.
3. Set the robot upright for two seconds for a short, smiling greeting. In the WASM simulator use **左に抱っこ**, **右に抱っこ** and **直立** in the IMU panel.

The IMU estimates posture. A purely vertical lift can go undetected, and holding the robot upright can look like set-down. Keep fingers clear of the neck. While held, automated head targets and pending petting moves are suppressed. Conversation, manually requested performances and Mini Apps take priority over cuddle feedback. Quiet hours mute the greeting. MODs keep their own handling.

For hardware acceptance, check brief bumps, carry during an ongoing rub, rocking speed, wake by touch, upright return, and persistence of the switch after reboot. Check that automatic head motion stops while held and resumes after set-down.

## Favorite touch and our signal

In **遊ぶ → なで方の好み** choose **好みを見る** to see the favorite or **好みをリセット** to start learning again. The five gestures are a tap, multiple taps, a hold, a one-way stroke and a back-and-forth rub. Only accepted head gestures count, at most once per kind in 10 seconds. A unique leader with at least three of the last 16 samples becomes the favorite. The next qualifying repeat and then every third repeat gets a special response (love, or a wink during the existing rub motion). Other gestures still work normally. Saving happens in batches of three and at shutdown. A sudden power loss can discard up to two pending samples.

After a one-way stroke, release the panel and allow time for the return-stroke window. Stack-chan turns slightly toward the stroke, closes its eyes and shows a heart. A favorite response can also ask **もっとなでて！** at most once every 30 seconds outside quiet hours. The prompt disappears automatically and requires no reply.

In **遊ぶ → ふたりの合図** choose **3拍を教える**, **4拍を教える** or **5拍を教える** and tap the head that many times. Use short taps spaced 250–1600 ms apart. Wait for the replay and **きみの番だよ**, then repeat the rhythm for a nod. **合図で遊ぶ** replays it. Teaching a complete new rhythm replaces the previous one. **合図を消す** forgets only the signal. Registration and replies do not teach the favorite or grant Virtual Pet or rhythm game rewards.

With idle reactions enabled, the robot can occasionally initiate a saved signal (20% per eligible idle opportunity, at least 15 minutes after boot or the last exchange). The invitation ends quietly if no one responds within 12 seconds. A conversation, MOD, Mini App, focus session, low battery indication or quiet hours takes priority. Outside registration and reply windows, ordinary taps never trigger a signal. The device stores the carry switch, recent gesture names, personality samples, mode and relative intervals in `sc_touch/state` locally. The WASM simulator uses browser local storage.

For CoreS3 acceptance, verify each gesture, replay with and without audible cues, interrupt with conversation and a Mini App, power-cycle after a complete batch, and verify the two reset actions independently.

## Going out and weather (#84)

Set up the [LAN Gateway](../../gateway/INBOX_ja.md) with an explicit device ID and token. The device uses the inbox transport even if routine message polling is off. Under **天気 → 地域を選ぶ**, select a Japanese city, then choose **お出かけ前に**. The device starts with no city. **未設定** clears the region and both optional controls. The simulator uses the Workshop receiving form for its Gateway connection.

- **頭を3回タップ** lets three quick head taps request the same report. It is off by default. Long presses retain their normal reaction. Wait until the face is idle before asking.
- **読み上げ** is opt-in for speech engines that accept text. The fetch time, forecast and advice stay visible without speech. Quiet hours suppress reading aloud.
- The time is the original Gateway retrieval time in JST. The forecast uses the highest hourly precipitation probability and temperature range for the next three hourly endpoints. The umbrella reminder takes priority at 40% or more, followed by heat at 30°C or above, then cold at 5°C or below. These are suggestions, not warnings. Incomplete, old or unavailable forecasts give no advice.

The Gateway contacts [Open-Meteo](https://open-meteo.com/) on demand using city-centre coordinates. It caches results in memory per city for up to ten minutes, ending at the next hour. See the [data licence](https://creativecommons.org/licenses/by/4.0/) and [API terms](https://open-meteo.com/en/terms). The free endpoint is for non-commercial use. The weather request does not start the microphone or the conversation agent.

## Face following and welcome back (#83)

With the head near centre and the robot idle, select **遊ぶ → 顔を追う** (camera icon). The mode is off at boot and never resumes automatically. In the simulator, allow camera access. This mode requires live frames and will not substitute the preview test pattern. Head touch pauses while the camera is open. Tap **カメラ使用中・停止** on the LCD to stop, including while permission is pending. Conversation, manual actions and leaving the face screen take priority. Quiet hours, low battery or being carried can prevent activation.

- Face the camera in good light. The detector looks for roughly frontal faces about 40–120 pixels across in a 160×120 image. It follows the strongest cluster of detections, without identifying anyone. Side views, occlusion, pictures and background patterns can cause misses or false positives.
- Three consistent samples at least 400 ms apart enable motion. The centre dead zone is 16% of each half-axis. Smoothing and a maximum change of 0.03 radians per 100 ms tick limit jitter. Targets stay within ±25° yaw and ±12° pitch (approximately). A miss holds the last target.
- After a confirmed sighting, leave the frame for at least ten seconds, then come back. A stable return triggers one brief happy expression. A different person can trigger it too. The first sighting and brief gaps do not trigger it. The camera continues looking during absence until stopped.

### Detector choice and device checks

The CoreS3 and WASM builds use the same local [OpenCV 4.4.0 frontal LBP cascade](https://github.com/opencv/opencv/blob/4.4.0/data/lbpcascades/lbpcascade_frontalface.xml). A scan uses a 38,400-byte RGB565 frame and a reusable 28,324-byte integral image. These figures exclude camera driver buffers and runtime overhead. The session closes each frame and clears the integral image. No image is saved or sent to the Gateway. Running the detector remotely on equivalent raw input would require a connection and 96,000 bytes/s at 2.5 fps before transport overhead. The host C probe reports CPU time on a small public-domain fixture in CI. It does not measure device latency or Gateway round trips.

Before release, check camera orientation and actual movement on both axes, centre stability, prolonged absence and a single greeting on return. Measure frame time, free heap and responsiveness on CoreS3. Interrupt with conversation and manual actions, repeat stop/start and verify camera preview and head touch recover.

## Sound play (#82)

Open **遊ぶ → 音あそび** and choose Start at normal sensitivity. Choose high for softer sounds or low in noisy rooms. The microphone indicator appears only for this round. Wait a moment, then clap or make one to four short sounds 180–890 ms apart. The device listens for at most 20 seconds. Touch the head or select Stop to cancel. Leaving the face screen or starting a conversation also ends the round.

The detector uses 10 ms windows of local mono PCM16 at 16 kHz. It ignores the first 200 ms, rejects sustained sound, and stores only transient strengths and timing in memory. It cannot identify the source of a sound. No speech recognition, recording storage or network upload is involved. After four beats or about 900 ms without another onset the microphone closes **before** playback. Softer beats return a lower chirp and stronger beats a higher one. The last beat prompts a small nod or wink. Starting another round requires explicit input. Quiet hours, low battery and active conversations take priority.

In the browser simulator enable microphone input and allow site access before starting. On CoreS3 verify all three sensitivity levels, pulse spacing, silence timeout, cancellation while listening and conversation takeover. Confirm the reply never triggers another recording.

## Personality and mood

Open **遊ぶ → 性格と機嫌 → 今の様子** to see personality and current mood. Automatic learning starts balanced. A unique leader with at least three observations in the last 24 becomes the personality. At most one observation counts every 30 seconds per personality. The latest accepted interaction also sets a temporary mood for three minutes, even when learning is paused. Mood returns to neutral after a restart.

| Personality | Interaction | Mood | More likely idle reactions |
| --- | --- | --- | --- |
| 甘えん坊 (Cuddly) | Hold, stroke, rub or finish a cuddle without rocking to sleep | Happy | Shy, relieved, listening |
| 元気 (Lively) | Tap, multiple taps or match our signal | Playful | Nod, wink, stretch |
| のんびり (Easygoing) | Rock to sleep | Sleepy | Doze, yawn, relieved |
| 好奇心旺盛 (Curious) | Launch rock-paper-scissors or fortune from Companion | Intrigued | Look around, curious, thinking |

Pick a personality to pause learning and keep the existing history. **自動で育つ** resumes learning. **性格をリセット** clears personality and mood, resumes learning and preserves favorite touch, our signal and the carry switch. Personality shares the local gesture save batch. Virtual Pet rewards and conversation prompts are independent.

Each eligible idle reaction starts with weight 1. Personality adds 2 and mood adds 3 to matching reactions. Timing and intensity stay unchanged. Quiet hours and low battery still allow only yawning. On CoreS3, check the status after each interaction, after a restart and after three minutes of rest. Check that idle movements stop during carry, conversation and Mini Apps.

## Setup

The device startup Wi-Fi settings show the current connection state and the
saved SSID separately. A disconnected state does not mean saved credentials
have been erased. When both SSID and password are saved, **Start saved** proceeds
to normal boot, which connects using those credentials. **Offline** remains a
separate action with confirmation before clearing the saved credentials.

In Web Preferences, select `conversation.backend`: `none` (default), `gateway`, or `usb`. Set `conversation.autoStart` to start the selected conversation after boot. For Gateway, supply `gateway.endpoint`, `gateway.deviceId`, `gateway.clientId`, and `gateway.token`. Enable `gateway.microphone` explicitly for voice input. Save and restart. AI provider credentials stay on the Gateway; the robot stores only its Gateway credential.

Set `companion.greetingOnBoot` or `companion.idleReactions` to `0` to disable autonomous character actions. A `none` backend needs no network. Dedicated USB diagnostic manifests retain their default backend and auto-start settings when no preference overrides them.

### Low-battery notice

`companion.lowBatteryNotice` (default on; unset means on) makes Companion watch the battery level on devices that can report it. Starting a few seconds after boot, the level is polled every 60 seconds. A single dropped or out-of-range reading is ignored, and a change of state needs two consecutive readings (a first reading that is already low is reported immediately). The hysteresis uses separate enter and recover levels, so a level hovering near the limit does not toggle.

- When the level becomes low, the robot plays one sleepy yawn and shows a short balloon (「電池が少ないよ…充電してね」 / "Battery low... please charge me") for a few seconds, then removes only that balloon. It is not shown again until the level has recovered and dropped again.
- The notice is only shown when the robot is free (no conversation, audio, MOD, or active reaction/performance). Otherwise it is kept pending and retried on the next poll.
- While low, idle reactions are spaced three times further apart and limited to the calm yawn. Conversation, menu and touch actions are not restricted.
- Devices without a battery reader (for example the WASM simulator) do nothing: no timer is created.
- Setting `companion.lowBatteryNotice` to `0` disables both the notice and the idle reduction, and no polling is performed.
- Charging state is not detected. When quiet hours (see below) are also active, the quieter setting wins for each aspect: reactions use only the calm yawn at the low quiet-hours intensity, and the idle gap stays stretched while the battery is low.

Caveat for the original M5Stack (IP5306): the chip reports only five coarse levels, and the reader returns `0` for an unknown value. A unit powered only over USB may therefore be reported as low; turn the setting off for such units.

The setting is on by default because it only reduces motion, does nothing where the level is unavailable, and can be switched off.

Real-device confirmation of discharge behavior (record result and date):

| Device | Result |
| --- | --- |
| AXP2101 (CoreS3) | not yet verified |
| Core2 (AXP192/AXP2101) | not yet verified |
| IP5306 (original M5Stack), on battery and USB-only | not yet verified |
## Time-aware greeting and quiet hours

Companion reads the wall clock only through the pure helpers in `firmware/host/app/companion-time.ts` (the clock-synced check uses the same threshold as the network service and the status bar). The UTC offset comes from `time.timezone`. It is a fixed offset, so daylight saving time is not applied.

- **Greeting by time of day.** If the clock is synced when the boot greeting fires (800 ms after boot), the greeting intensity varies slightly by local time: morning 05:00-10:00 is the strongest, daytime 10:00-17:00 is moderate, and evening/night is the gentlest. Lines of dialogue are not changed.
- **Quiet hours.** Set `companion.quietHours` to `1` to enable (unset or any other value means off, the previous behavior). `companion.quietStart` and `companion.quietEnd` are minutes since local midnight (0-1439). Unset or invalid values fall back to 22:00 (1320) and 07:00 (420). The start is inclusive, the end is exclusive, a window that crosses midnight is supported, and equal values disable the window. During quiet hours, idle reactions are limited to `sleepy-yawn` at intensity 0.1, and the boot greeting is a faint reaction instead of a voiced performance. The Web Preferences page offers 30-minute choices.
- **Not affected.** Taps, drawer buttons, and conversations behave as usual, and idle reactions already do not start during a conversation or touch.
- **Clock not synced.** Without SNTP sync (no Wi-Fi, or SNTP has not completed), Companion keeps the previous behavior and never guesses a time of day. There is no retry: a device whose clock is still unset 800 ms after a cold boot greets as before, and idle quieting starts working once the clock syncs.
- **Not covered.** Screen dimming is not implemented. When low battery and quiet hours are both active, idle reactions use only the calm yawn at the low intensity and the idle gap stays stretched (see Low-battery notice). The one-time low-battery notice is still shown when the robot is free.

Real-device verification of the time-of-day greeting and quiet hours on M5StackChan CoreS3 has not been done. It is tracked separately from this implementation; CI and the simulator are not a substitute.

## Simulator verification

From `firmware/`, run `npm run build:wasm` using the pinned Moddable/Emscripten setup. From `web/`, run `npm run dev` and open `/simulator/`. The Conversation panel applies a Gateway endpoint/token and restarts the firmware. Start, send text, and stop through this panel. The browser transports JSON; session state, tool execution, gestures, and speech run in the same firmware Dock as CoreS3.

Use an echo Gateway for offline checks (see `gateway/README.md`). Browser microphone input is optional and requires permission and a secure browser context (localhost works). Enable it only when testing voice. Automated tests use synthetic input and localhost, without recording a physical microphone or calling a paid provider.

## Audio behavior and limits

CoreS3 input uses PCM16 at 16 kHz, averaging native stereo channels into 20 ms mono frames. Capture is half duplex: it runs only while listening and stops during recognition, replies, other local audio, disconnect, and deactivation. The mic resumes after local TTS or streamed Gateway audio playback actually finishes. A reply arriving after stop cannot restart it.

Gateway PCM output starts as frames arrive. The Piu-independent sink keeps at most 64 KiB of queued PCM and drains native AudioOut or browser Web Audio before listening resumes. Gateway TTS sends paced 20 ms packets; a reply can exceed the former six-second limit without buffering the whole turn. Overflow, agent errors, disconnect and deactivation stop output.

Tap the face during recognition/speech or use **応答を中断 / Interrupt response** in the Web panel to cancel the current response and return to listening. **Stop conversation** still ends the session. Both Gateway and firmware must support `response.cancel` / `response.cancelled`; no acknowledgement within five seconds reports a blocked state. Microphone capture stays off until acknowledgement and local speech cleanup complete. Full duplex, voice-triggered interruption and AEC remain future work.

Gateway defaults to a short Japanese tabletop-robot personality; `agent.instructions` overrides it. Named `stackchan.react` and `stackchan.perform` tools use `{ "name": "delighted", "intensity": 0.7 }` and `{ "name": "cheer" }`, matching firmware tool schemas.

## Tracing normal idle behavior (#40)

Boot the standard firmware with no MOD installed, enable idle reactions, and leave the drawer closed on the face screen. Record the USB log from boot. Each `[idle] scheduled` line gives the delay in milliseconds and low-battery state. Allow up to 90 seconds, or 270 seconds at low battery. The `fired` line records the carry lock and skip reason. If eligible, `selected` reports the gesture and whether playback started. A successful start alone does not confirm visible motion. Check the face and neck, then test real head touches and open **遊ぶ → 性格と機嫌 → 今の様子**.

## Separate physical-device acceptance

Hardware is not connected for this implementation. Track the acceptance checklist in [Issue #43](https://github.com/kumakumapon/stack-chan/issues/43). Before device release, validate the CoreS3 input channel polarity/level, intelligible STT, no speaker feedback, TTS completion timing, servo motion range, petting and tap behavior, Wi-Fi recovery, and repeated start/stop. Confirm USB mode after changing backends. CI checks release compilation and the generated CoreS3 linker module table, and the installer bundle stages that same release binary.
