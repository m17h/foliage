# The painted art

Everything in `assets/art/` is painted by the programs in `art/src/` (a brush kit in `paint.mjs`,
then one file per family). Change a program, run it again, and it repaints its pictures.

The programs need the npm package `@napi-rs/canvas`, which the game itself does not use. Install it
in any folder outside the project and point `CANVAS_HOME` at that folder:

    npm install --prefix <folder> @napi-rs/canvas
    CANVAS_HOME=<folder> node art/src/sub.mjs                 submarine, arm, her name
    CANVAS_HOME=<folder> node art/src/city.mjs [names]        buildings, streets, cliffs
    CANVAS_HOME=<folder> node art/src/things.mjs [families]   keep, boat, life, prop, pocket
    CANVAS_HOME=<folder> node art/src/backdrop.mjs [families] sky, skyline, water, far, mid, rocks, ui

Palette: ink-teal water and pale verdigris stone. Amber only for the submarine, lamps and
keepsakes. Pale aqua (#a6efd2) for the city's living lights. Light falls from the upper left.

The lettering uses IM Fell English by Igino Marini (SIL Open Font License, text beside each font).
