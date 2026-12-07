# Dreamspace visual assets

The release includes the original Astral Projection moonlit city illustration, garden, ocean and portal scenes, and the app’s favicon. The ten fictional beta members each have an original 320 × 320 illustrated WebP portrait. Their files are in `public/assets/avatars/` and their account assignments are in `seed/beta-profiles.json`. All these assets are bundled locally.

The starter dreams are fictional text for beta testing. They are shared posts attached to their respective database accounts. New likes and comments come from signed-in members.

The app uses Lucide icons. Redistribution notices for bundled frontend libraries are in `licenses/`. Uploaded or generated personal artwork is stored separately by the server in its data directory.

## Lucid Dream artwork

The welcome gallery is Sahand's original interactive Dream Mosaic from https://lucid-dream-opening.sahandhassani.chatgpt.site. Its local copy includes the original geometry and library attribution files. The whale crescent and the ten narrative illustrations in public/assets/dreams were generated for this web beta, with each image based on its fictional member's dream.

The original MP4 is versioned in three byte-for-byte parts in artwork/source-film/. The prebuild and development hooks assemble it and verify its SHA-256 digest. The bundled dist/ includes the complete film.
