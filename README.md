<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/cd91914d-11b9-415b-9953-da59e9b18c44

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`
4. Verify locked features (also runs automatically on `npm run build`):
   `npm run verify`

See [LOCKED_FEATURES.md](./LOCKED_FEATURES.md) for the locked UI, gameplay, voice, and fullscreen contracts that must remain intact unless explicitly updated.
