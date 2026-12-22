# Sound written freely, with control around it

Build plan 4m, M7. Owner, 2026-12-22: let agents write the sound freely, and keep the control around it. This replaces
the order in [one system for music and effects](2026-12-21-sound-system.md); its idea ("the file is the frame, code and
recordings are the sound") stays and is taken to its end. Evidence: [plain agent against Foliage](../research/2026-12-22-sound-plain-or-foliage.md).

## The idea

**The agent writes a program that makes the sound, any way it likes. Foliage gives it a frame, and the frame is what
a person sees and changes.** The same for a song, a footstep and a swamp.

| The agent is free in | Foliage's frame keeps |
| --- | --- |
| How every sound is made, mixed and mastered | Name, description, length, loop point, takes, distance, ducking, swap, compare |
| Which numbers a person may turn, and what they are called | Those numbers as sliders, and the person's values |
| Whether there is a score | The score when there is one: notes, tempo, key, sections, still editable by hand |
| Which parts the sound is split into | A level and a mute for each part, per section where there are sections |
| Its own recordings, with their licence noted | Rendering, keeping the result, checking it, credits |

## How it works

1. **One file of code per sound**, in the project next to its frame: `music/<name>.song.json` or `sounds/<name>.sound.json` has
   `"code": "<file>.js"`. The code may import other project files, so several sounds can share an instrument or a room.
2. **It returns audio.** Raw samples, a Web Audio style graph, or both. One stereo signal, or named parts. An
   optional master step runs after the person's levels, so a level or a mute never means running the whole program again.
3. **It is given**: sample rate, length, slider values, take number, seeded random numbers, the score if there is one (notes in
   seconds, after the person's edits), recordings, the project's own audio files, and a small library of helpers it may ignore.
4. **Loops are solved at the root.** What rings past the end is laid over the loop's start, also with an intro. The
   answer says where it goes round and whether that is clean, in words that leave no doubt.
5. **Takes and live values.** An effect is rendered once per take, never the same twice. A slider can be live (engine speed,
   distance) and followed by the game.
6. **Any other way is fine too.** An agent may make a file with Python or anything else. The frame then keeps the script it was
   made with beside it, and a person still has name, level, takes, loop and swap.
7. **Same sandbox** as code instruments: own process, no network, files or Node. Rendered once, kept on disk, and games ship
   audio, never this code.

## Decisions

- **This is the default route**, for music and effects. Track instruments, presets and JSON recipes stay as they are for the songs
  and sounds people have, and as a shortcut. They get no new fields. Existing files sound the same, bit for bit.
- **The first read is short**: one topic for both music and effects, with the format, the limits, one song and one effect as
  examples. Lists of instruments and recordings, craft and fields are read when wanted.
- **From the effects prototype we take** the recordings with their licences (with names, takes, seconds and a word on the character),
  its physical models and processors as helpers for code, sliders on the Sounds page, live values and carrying distance. **We leave** its
  larger recipe format.
- **Sounds are made for this game**, like its art. Built-in sounds are for a quick test, or when asked for.
- **Nobody hears it but the person.** Agents stopped after a third of their time because the numbers were clean. The guide asks for a
  second pass on the weakest thing, says that clean numbers are not quality, and offers versions when taste decides.
- **The person always knows what they can change.** A song without a score says so in plain words, and shows its sliders, parts and code.

## Done when

- A fresh agent with only the guide writes a song and a set of effects this way, without being told to and without failing on limits.
- The four briefs of the first test are made again this way, and put blind beside the plain versions for the owner.
- A person can turn a slider, mute a part, change a note (with a score), swap and compare, for music and effects alike.
- Existing projects open, play and sound as before.
