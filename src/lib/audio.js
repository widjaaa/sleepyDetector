/**
 * WebAudioAlarm
 * Manages non-blocking audio alarm synthesis directly using the browser's Web Audio API.
 * Synthesizes a clean 1000Hz tone dynamically in hardware, eliminating static asset dependencies.
 */
export class WebAudioAlarm {
  constructor() {
    this.audioCtx = null;
    this.oscillator = null;
    this.gainNode = null;
    this.isPlaying = false;
  }

  /**
   * Initializes the AudioContext in response to a user action (security requirement).
   */
  init() {
    if (this.audioCtx) return;
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AudioContextClass();
    } catch (e) {
      console.error("Web Audio API is not supported in this browser:", e);
    }
  }

  /**
   * Starts the continuous warning alarm beep.
   */
  play() {
    this.init();
    if (!this.audioCtx) return;
    if (this.isPlaying) return;

    // Resume context if suspended by browser autoplay policy
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume();
    }

    try {
      this.oscillator = this.audioCtx.createOscillator();
      this.gainNode = this.audioCtx.createGain();

      // Configure oscillator (sine wave beep at 1000Hz)
      this.oscillator.type = 'sine';
      this.oscillator.frequency.setValueAtTime(1000, this.audioCtx.currentTime);

      // Volume control (soft but noticeable 30% amplitude)
      this.gainNode.gain.setValueAtTime(0.3, this.audioCtx.currentTime);

      // Connect nodes: Oscillator -> Volume Gain -> Sound Output (destination)
      this.oscillator.connect(this.gainNode);
      this.gainNode.connect(this.audioCtx.destination);

      this.oscillator.start();
      this.isPlaying = true;
    } catch (e) {
      console.error("Failed to start Web Audio oscillator:", e);
    }
  }

  /**
   * Stops the warning alarm immediately.
   */
  stop() {
    if (!this.isPlaying) return;
    try {
      if (this.oscillator) {
        this.oscillator.stop();
        this.oscillator.disconnect();
        this.oscillator = null;
      }
      if (this.gainNode) {
        this.gainNode.disconnect();
        this.gainNode = null;
      }
      this.isPlaying = false;
    } catch (e) {
      console.error("Failed to gracefully stop Web Audio oscillator:", e);
    }
  }
}
