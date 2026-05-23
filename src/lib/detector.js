/**
 * DrowsinessDetector
 * Implements the vector geometry and mathematical logic for the Eye Aspect Ratio (EAR)
 * and FPS-independent time accumulators in JavaScript.
 */
export class DrowsinessDetector {
  // Face Mesh Landmarks Indices
  static LEFT_EYE_CALC_INDICES = [362, 385, 387, 263, 373, 380];
  static RIGHT_EYE_CALC_INDICES = [33, 160, 158, 133, 153, 144];

  static LEFT_EYE_CONTOUR = [362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398];
  static RIGHT_EYE_CONTOUR = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246];

  constructor(earThreshold = 0.20, timeThreshold = 2.5) {
    this.defaultThreshold = earThreshold;
    this.calibratedEarThreshold = earThreshold;
    this.earThreshold = earThreshold;

    this.defaultTimeThreshold = timeThreshold;
    this.timeThreshold = timeThreshold;

    // State parameters
    this.eyeClosedStartTime = null;
    this.elapsedClosedTime = 0.0;
    this.isDrowsy = false;
    this.smoothedEar = null;

    // Live Calibration Parameters
    this.isCalibrating = false;
    this.calibrationFrames = [];
    this.calibrationPitchRatios = [];
    this.calibrationLimit = 60; // 60 frames (~2s at 30 FPS)
    this.baselineEar = null;
    this.baselinePitchRatio = 1.05;

    // Dynamic Look-Down Compensation state
    this.isLookingDown = false;
  }

  /**
   * Calculates the 3D Euclidean distance between two MediaPipe keypoints.
   */
  static calculateDistance(p1, p2) {
    return Math.sqrt(
      Math.pow(p1.x - p2.x, 2) +
      Math.pow(p1.y - p2.y, 2) +
      Math.pow(p1.z - p2.z, 2)
    );
  }

  /**
   * Computes the Eye Aspect Ratio (EAR) for a single eye set.
   * Formula: (dist(p2, p6) + dist(p3, p5)) / (2.0 * dist(p1, p4))
   */
  calculateSingleEyeEar(landmarks, indices) {
    const p1 = landmarks[indices[0]]; // Horizontal corner (inner/outer)
    const p2 = landmarks[indices[1]]; // Vertical top 1
    const p3 = landmarks[indices[2]]; // Vertical top 2
    const p4 = landmarks[indices[3]]; // Horizontal corner (outer/inner)
    const p5 = landmarks[indices[4]]; // Vertical bottom 2
    const p6 = landmarks[indices[5]]; // Vertical bottom 1

    const v1 = DrowsinessDetector.calculateDistance(p2, p6);
    const v2 = DrowsinessDetector.calculateDistance(p3, p5);
    const h = DrowsinessDetector.calculateDistance(p1, p4);

    if (h < 1e-6) return 0.0; // Avoid division by zero
    return (v1 + v2) / (2.0 * h);
  }

  /**
   * Processes raw landmark points. Updates state metrics and timers.
   * @param {Array} landmarkList - Raw 3D normalized coordinate list from MediaPipe.
   * @returns {Object} { smoothedEar, isDrowsy, isLookingDown, elapsedClosedTime }
   */
  processLandmarks(landmarkList) {
    if (!landmarkList || landmarkList.length === 0) {
      this.eyeClosedStartTime = null;
      this.elapsedClosedTime = 0.0;
      this.isDrowsy = false;
      return {
        smoothedEar: this.smoothedEar || 0.0,
        isDrowsy: false,
        isLookingDown: false,
        elapsedClosedTime: 0.0
      };
    }

    // 1. Calculate Head Pitch (tilt down) heuristic
    // Forehead: 10, Nose Tip: 4, Chin bottom: 152
    const p10 = landmarkList[10];
    const p4 = landmarkList[4];
    const p152 = landmarkList[152];
    const h1 = p4.y - p10.y;
    const h2 = p152.y - p4.y;
    const pitchRatio = h1 > 1e-6 ? h2 / h1 : 1.05;

    // 2. Calculate EAR for both eyes
    const leftEar = this.calculateSingleEyeEar(landmarkList, DrowsinessDetector.LEFT_EYE_CALC_INDICES);
    const rightEar = this.calculateSingleEyeEar(landmarkList, DrowsinessDetector.RIGHT_EYE_CALC_INDICES);
    const rawAvgEar = (leftEar + rightEar) / 2.0;

    // 3. Apply Temporal Low-pass Filter (Smoothing) to completely wipe out coordinate jitter
    if (this.smoothedEar === null) {
      this.smoothedEar = rawAvgEar;
    } else {
      this.smoothedEar = 0.65 * rawAvgEar + 0.35 * this.smoothedEar;
    }

    // 4. Handle dynamic open-eyes calibration sequences
    if (this.isCalibrating) {
      this.calibrationFrames.push(rawAvgEar);
      this.calibrationPitchRatios.push(pitchRatio);

      if (this.calibrationFrames.length >= this.calibrationLimit) {
        this.baselineEar = this.calibrationFrames.reduce((a, b) => a + b, 0) / this.calibrationFrames.length;
        this.baselinePitchRatio = this.calibrationPitchRatios.reduce((a, b) => a + b, 0) / this.calibrationPitchRatios.length;

        // Dynamic EAR threshold set at exactly 72% of open eyes baseline
        this.calibratedEarThreshold = parseFloat((this.baselineEar * 0.72).toFixed(3));
        this.earThreshold = this.calibratedEarThreshold;

        this.isCalibrating = false;
        this.calibrationFrames = [];
        this.calibrationPitchRatios = [];
        console.log(`[Calibration Complete] Baseline EAR: ${this.baselineEar.toFixed(3)}, Baseline Pitch: ${this.baselinePitchRatio.toFixed(3)}, Dynamic Threshold: ${this.earThreshold.toFixed(3)}`);
      }
    }

    // 5. Look-Down Pitch Angle Compensation
    if (!this.isCalibrating) {
      // Tilt threshold activated when current pitch drops by 18% or more relative to calibrated baseline
      this.isLookingDown = pitchRatio < (this.baselinePitchRatio * 0.82);

      if (this.isLookingDown) {
        // Decrease EAR sensitivity and expand frame trigger buffer (4.5s) to allow relaxed look-down glances
        this.earThreshold = Math.max(0.11, this.calibratedEarThreshold - 0.050);
        this.timeThreshold = 4.5;
      } else {
        // Restore calibrated standard configurations
        this.earThreshold = this.calibratedEarThreshold;
        this.timeThreshold = this.defaultTimeThreshold;
      }
    }

    // 6. Accumulate FPS-Independent Timers using real-time epoch epochs
    if (this.smoothedEar < this.earThreshold) {
      if (this.eyeClosedStartTime === null) {
        this.eyeClosedStartTime = Date.now();
      }
      this.elapsedClosedTime = (Date.now() - this.eyeClosedStartTime) / 1000.0; // In seconds

      if (this.elapsedClosedTime >= this.timeThreshold) {
        this.isDrowsy = true;
      }
    } else {
      this.eyeClosedStartTime = null;
      this.elapsedClosedTime = 0.0;
      this.isDrowsy = false;
    }

    return {
      smoothedEar: parseFloat(this.smoothedEar.toFixed(3)),
      isDrowsy: this.isDrowsy,
      isLookingDown: this.isLookingDown,
      elapsedClosedTime: parseFloat(this.elapsedClosedTime.toFixed(1))
    };
  }

  /**
   * Starts baseline calibration.
   */
  triggerCalibration() {
    this.isCalibrating = true;
    this.calibrationFrames = [];
    this.calibrationPitchRatios = [];
    this.baselineEar = null;
    console.log("[Calibration Started] Keep your eyes open and look at the webcam.");
  }

  /**
   * Resets parameters back to factory static settings.
   */
  resetToDefaults() {
    this.earThreshold = this.defaultThreshold;
    this.calibratedEarThreshold = this.defaultThreshold;
    this.timeThreshold = this.defaultTimeThreshold;
    this.baselineEar = null;
    this.baselinePitchRatio = 1.05;
    this.eyeClosedStartTime = null;
    this.elapsedClosedTime = 0.0;
    this.isDrowsy = false;
    this.isCalibrating = false;
    this.calibrationFrames = [];
    this.calibrationPitchRatios = [];
    this.isLookingDown = false;
    this.smoothedEar = null;
    console.log("[Reset Completed] Restored standard EAR and pitch variables.");
  }
}
