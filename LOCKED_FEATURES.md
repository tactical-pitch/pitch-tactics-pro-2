# Pitch Tactics — Locked Feature Baseline

**RULE FOR ALL FUTURE CHANGES (AI ASSISTANTS & DEVELOPERS):**
The features and design contracts listed below are **LOCKED**. Do **not** alter, remove, restyle, or bypass any locked behavior unless the user explicitly asks to change that specific behavior.

Run `npm run verify` (automatically enforced during `npm run build`) after any change.

---

## 1. Visual Theme & Color Locks (`src/shared/types.ts`)
- **UI Palette (CN Brand — White Majority):** Clean white canvas (`#FFFFFF` / `#F8FAFC` / `#F1F5F9`), hairline borders (`#E2E8F0`), CN obsidian black ink & logo anchor (`#0D0D0D` / `#181818`), and CN logo light blue (`#62A9F1` fills with dark ink, `#1A6FC4` accessible blue text on white).
- **Rugby Field Palette:** Green turf (`#0B3D20` surround, `#15803D` / `#166534` stripes) with white pitch markings and goalposts.
- **Team Jerseys:** Home = light blue (`#62A9F1` with dark `#0D0D0D` numbers), Away = red (`#EF4444` with `#FFFFFF` numbers).

## 2. View Isolation & Layout Locks
- **TV Broadcast View (`src/components/TVBroadcastView.tsx`):** Pure 16:9 broadcast pitch + scorebug + scannable QR code (`?pin=...&view=controller&source=qr`). Must **never** render Coach Tools (`CoachDrawer`).
- **Mobile/Tablet Controller (`src/components/PhoneController.tsx` & `src/App.tsx`):**
  - Automatic full-viewport mobile/tablet detection (`detectTouchMobileOrTablet`).
  - Supports **Pad Only** (in-person) and **Pitch + Pad** split-screen (remote sessions).
  - Connected player names (`p.controllerName`) **must remain visible** under jersey tokens in both TV View and **Pitch + Pad** split-screen (`src/components/PitchCanvas.tsx`).

## 3. Room, Role & Gameplay Locks (`server/roomManager.ts`)
- 6-character Room PIN generated on Host attach or Coach room creation.
- Coach role protected by `COACH_PASSCODE` (`BOKKE2027` default or env override).
- Jersey uniqueness enforced (`JERSEY_TAKEN` if already claimed).
- **Pause & Mute All:** Locks player movement and player mics (`role === 'player'`) while keeping Coach controls and Coach mic operational; restores pre-pause mic state when resumed.

## 4. Two-Way Squad Voice Locks (`src/lib/audio.ts`)
- Must support two-way voice regardless of whether Coach or Player joins/unmutes first:
  - Renegotiate audio transceivers when switching from muted (`recvonly`) to active (`sendrecv`).
  - Verify real WebRTC `inbound-rtp` / `outbound-rtp` bytes before disabling server `member:voice_chunk` relay.
  - Route autoplay-blocked `<audio>` elements through unlocked Web Audio fallback and expose 1-tap `onPlaybackBlocked` unlock banner in UI.

## 5. Fullscreen PWA Lock (`vite.config.ts`)
- PWA manifest retains `display: 'fullscreen'` and CN brand icons so installed phone/tablet home-screen launches run fullscreen without browser bars.

## 6. Coach Screen Casting Lock (`src/hooks/useScreenCast.ts`, `src/components/CastScreenModal.tsx`, `src/App.tsx`)
- Coaches on both **phone** and **laptop** can open the **Cast / Cast TV** menu from Coach mode (`PhoneController`, `CoachDrawer`, and Desktop header) to cast wirelessly (`PresentationRequest`), open/copy/QR-pair the dedicated pure TV display link (`?pin=XXXXXX&view=tv`), or toggle local TV Preview without dropping Coach controls.
- `?view=tv` always renders the clean edge-to-edge TV Broadcast screen without mobile controller hijack.
