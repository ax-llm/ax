# Website mascot

<img src="../media/axcee-mascot.png" width="104" alt="The Ax mascot"> <img src="../media/axcee-wordmark.png" width="104" alt="The Ax mascot peeking over the Ax lettering">

The standing mascot appears in the site header and the shared Quick Start guide. The homepage wordmark links to Quick Start in the visitor’s selected language. Keep the transparent originals in `media/` and the smaller web versions in `website/static/brand/`. The npm README also uses the public `/brand/axcee-mascot.webp` path.

<img src="../media/axcee-delivery.png" width="112" alt="The Ax mascot delivering a parcel"> <img src="../media/axcee-detective.png" width="112" alt="The Ax mascot inspecting a ladybug"> <img src="../media/axcee-listening.png" width="112" alt="The Ax mascot listening on headphones"> <img src="../media/axcee-reading.png" width="112" alt="The Ax mascot reading">

Use the `axcee` shortcode in the shared guide templates for the delivery, detective, listening and reading poses. On the homepage, each sticker links to its related guide. Give the link an accessible name and use `data-home-lang-href` for guides that follow the language picker.
