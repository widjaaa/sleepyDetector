# 👁️ Next.js Web-Based Drowsiness Detector

Welcome to the **Next.js Web-Based Drowsiness Detector**, a premium client-side cognitive neural monitoring dashboard. 

This application ports our high-performance desktop Python algorithm directly to a beautiful, responsive browser environment. It leverages **Google MediaPipe compiled in WebAssembly (WASM)** and the **Web Audio API** to deliver real-time, zero-latency drowsiness tracking with absolutely **zero server computation costs** and **100% user privacy**.

---

## 🎨 Design & Features

*   **⚡ WebAssembly Core (`@mediapipe/tasks-vision`)**: Google's official C++ compiled vision model running natively inside your browser. Video processing takes place completely locally in WebAssembly, rendering anti-aliased facial landmark contours at a smooth 60 FPS.
*   **🎹 Hardware Web Audio Synthesizer**: Connects directly to the browser's hardware sound node, generating a continuous 1000Hz sine wave alert beep on-the-fly. No external sound files or media servers required.
*   **📊 Live EAR Telemetry & Timeline Graph**: Features a high-fidelity rolling line graph rendered on HTML5 canvas plotting your last 100 frames of Eye Aspect Ratio (EAR), visually showing your blinks as dips relative to the dynamic threshold line.
*   **📐 Anti-Jitter Temporal Filter**: Integrates a low-pass filter that blends chronological history with active inputs to eliminate tracking jitter and stabilize metrics.
*   **⚖️ Self-Calibrating Look-Down Companion**: Measures head pitch angle dynamically (`Forehead 10 -> Nose 4 -> Chin 152`). Squinting and eyelid drooping while menunduk to type or look at your phone are compensated by automatically easing sensitivity parameters and extending alert timers to 4.5 seconds!
*   **🎛️ Interactive Controls Panels**: Real-time adjustment sliders to configure EAR sensitivity thresholds and alarm triggers dynamically.

---

## 🚀 Setup & Running Locally

Follow these simple steps to run your Next.js dashboard locally on your laptop:

### 1. Open Terminal & Go to the Web Folder
Open your terminal in the `web` subdirectory:
```bash
cd web
```

### 2. Install Node Dependencies
All core dependencies (Next.js, React, MediaPipe Tasks-Vision, and Lucide Icons) are pre-configured:
```bash
npm install
```

### 3. Launch Development Server
```bash
npm run dev
```

### 4. Open in Browser
Open your browser and navigate to:
```text
http://localhost:3000
```

---

## 🎮 How to Interact with the Dashboard

1.  **Start Stream**: Click the glowing **"Start Monitoring"** button. Accept the browser webcam permission prompt when presented.
2.  **Calibrate Open Eyes**: Look straight forward at your camera with normal wide-open eyes, then click the **"Calibrate Open Baseline"** button. The system will sample your facial metrics for 60 frames and set a perfectly matching threshold khusus untuk Anda!
3.  **Squint/Type Test**: Try tilting your head down slightly as if looking at a keyboard. Watch the status panel instantly shift to **`LOOKING DOWN (PAUSED)`** in cyber-cyan, letting you work comfortably while maintaining alert capabilities in the background.
4.  **Drowsiness Test**: Close your eyes fully. Watch the timer progress bar fill up. Once it hits **`2.5 seconds`** continuously (or **`4.5 seconds`** when menunduk), the screen flashes a pulsing red **`DROWSINESS ALERT`** warning and the high-frequency synthesizer alarm sounds continuously until you wake up.

---

## 📂 Web Folder Architecture

```text
web/
│
├── src/
│   ├── app/
│   │   ├── globals.css      # Custom HSL tokens, glow classes, and pulsing animations
│   │   ├── layout.js        # Core App-Router layouts
│   │   ├── page.js          # Main React entrypoint, camera handler, and canvas loop
│   │   └── page.module.css  # Bespoke modular grid tokens
│   │
│   └── lib/
│       ├── audio.js         # Web Audio API oscillator alarm synthesizer class
│       └── detector.js      # Javasript geometry calculations (EAR, Pitch, Temporal, and Timer)
│
├── package.json             # Pinned package dependency manifest
└── next.config.mjs          # Next.js bundler settings
```
