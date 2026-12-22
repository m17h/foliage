# Where the art comes from

Everything is made by scripts, so a change is an edit and a re-run.

- Models: `assets/models/**/*.blender.py` (run with the editor's 3D tools; each writes the .glb files beside it).
  1 unit = 1.5 cm. Sea level is y 0, the desk top y -2.6.
- Printed things (notebook, mug label, book spines, sticky note, ruler, envelope, paper, logo):
  `art/src/print.html`, cut into `art/textures` (which the desk models wear) and `assets/ui` by `art/src/print.steps.js`
  (open the page in a headless browser and run the steps).
- Fonts: Gaegu (the Gaegu Project Authors, SIL Open Font License) and Chewy (Sideshow, Apache License 2.0; only in the
  logo and on the printed things). Their licences lie beside them.
- Cotton wool and cat fur are drawn live by `lib/fluff.ts`; rain and lightning by `lib/weather.ts`; the sea by `behaviors/DishSea.ts`.
