"use client";

import { useEffect, useRef, useState } from "react";
import { Play, Square, Activity, Bell, Eye, Settings, RefreshCw, Zap, Shield, Sparkles } from "lucide-react";
import { DrowsinessDetector } from "../lib/detector";
import { WebAudioAlarm } from "../lib/audio";

export default function DrowsinessDetectorDashboard() {
  // Elements Reference Hooks
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const chartCanvasRef = useRef(null);
  const detectorRef = useRef(null);
  const alarmRef = useRef(null);

  // Engines references
  const faceLandmarkerRef = useRef(null);
  const activeStreamRef = useRef(null);
  const animationFrameIdRef = useRef(null);
  const earHistoryRef = useRef([]);

  // React State Hook variables
  const [isLoading, setIsLoading] = useState(true);
  const [loadingStep, setLoadingStep] = useState("Initializing WASM Engine...");
  const [isCameraActive, setIsCameraActive] = useState(false);
  
  // Real-time telemetry synced to React UI
  const [metrics, setMetrics] = useState({
    ear: 0.0,
    threshold: 0.20,
    timeThreshold: 2.5,
    elapsed: 0.0,
    isDrowsy: false,
    isLookingDown: false,
    baselineEar: null,
    isCalibrating: false
  });

  // Adjustable UI control parameters
  const [earThreshSlider, setEarThreshSlider] = useState(0.20);
  const [timeThreshSlider, setTimeThreshSlider] = useState(2.5);

  // Initialize Core Engines
  useEffect(() => {
    // Instantiate Detector and Alarm
    detectorRef.current = new DrowsinessDetector(0.20, 2.5);
    alarmRef.current = new WebAudioAlarm();

    // Dynamically load MediaPipe tasks-vision inside browser env to prevent Next.js SSR crashes
    const loadMediaPipe = async () => {
      try {
        setLoadingStep("Loading Google WASM Face Mesh Solver...");
        const vision = await import("@mediapipe/tasks-vision");
        
        setLoadingStep("Preparing Fileset Resolvers...");
        const filesetResolver = await vision.FilesetResolver.forVisionTasks(
          "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
        );

        setLoadingStep("Downloading AI Geometry Models (~5.6MB)...");
        const landmarker = await vision.FaceLandmarker.createFromOptions(filesetResolver, {
          baseOptions: {
            modelAssetPath: "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
            delegate: "GPU"
          },
          runningMode: "VIDEO",
          numFaces: 1,
          outputFaceBlendshapes: false
        });

        faceLandmarkerRef.current = landmarker;
        setIsLoading(false);
      } catch (err) {
        console.error("Critical error starting MediaPipe vision libraries:", err);
        setLoadingStep("Failed to launch models. Please check your web connection.");
      }
    };

    loadMediaPipe();

    // Cleanup resources on component destruction
    return () => {
      stopCamera();
      if (alarmRef.current) alarmRef.current.stop();
    };
  }, []);

  // Update Detector parameters when UI sliders are modified
  useEffect(() => {
    if (detectorRef.current) {
      detectorRef.current.earThreshold = earThreshSlider;
      detectorRef.current.calibratedEarThreshold = earThreshSlider;
      setMetrics(prev => ({ ...prev, threshold: earThreshSlider }));
    }
  }, [earThreshSlider]);

  useEffect(() => {
    if (detectorRef.current) {
      detectorRef.current.timeThreshold = timeThreshSlider;
      detectorRef.current.defaultTimeThreshold = timeThreshSlider;
      setMetrics(prev => ({ ...prev, timeThreshold: timeThreshSlider }));
    }
  }, [timeThreshSlider]);

  // Start Browser Camera Stream
  const startCamera = async () => {
    try {
      if (activeStreamRef.current) return;
      
      // Unlock browser audio autoplay restrictions on user click action
      if (alarmRef.current) {
        alarmRef.current.init();
      }
      
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 1280, height: 720, facingMode: "user" },
        audio: false
      });

      videoRef.current.srcObject = stream;
      activeStreamRef.current = stream;
      setIsCameraActive(true);

      // Start the rendering loop
      videoRef.current.onloadedmetadata = () => {
        videoRef.current.play();
        animationFrameIdRef.current = requestAnimationFrame(inferenceLoop);
      };
    } catch (err) {
      alert("Failed to access camera. Please check your system/browser permissions.");
      console.error("Camera access error:", err);
    }
  };

  // Stop Browser Camera Stream
  const stopCamera = () => {
    if (animationFrameIdRef.current) {
      cancelAnimationFrame(animationFrameIdRef.current);
      animationFrameIdRef.current = null;
    }
    if (activeStreamRef.current) {
      activeStreamRef.current.getTracks().forEach(track => track.stop());
      activeStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setIsCameraActive(false);
    if (alarmRef.current) alarmRef.current.stop();

    // Reset status HUD metrics
    setMetrics(prev => ({
      ...prev,
      ear: 0.0,
      elapsed: 0.0,
      isDrowsy: false,
      isLookingDown: false
    }));
  };

  // Inference Loop executing at 60 FPS
  const inferenceLoop = () => {
    if (!videoRef.current || !canvasRef.current || !faceLandmarkerRef.current) return;

    const video = videoRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");

    // Guard: Prevent passing uninitialized or empty video frames to MediaPipe, 
    // which causes internal WebGL texture creation crashes in WebAssembly.
    if (video.paused || video.ended || video.currentTime === 0 || video.videoWidth === 0 || video.readyState < 2) {
      if (activeStreamRef.current) {
        animationFrameIdRef.current = requestAnimationFrame(inferenceLoop);
      }
      return;
    }

    // Match overlay canvas coordinates dynamically to video aspect scale
    if (video.videoWidth > 0 && canvas.width !== video.videoWidth) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
    }

    try {
      // Execute fast WebAssembly Face landmark inference
      const timestamp = performance.now();
      const results = faceLandmarkerRef.current.detectForVideo(video, timestamp);

      let currentEar = 0.0;
      let isDrowsy = false;
      let isLookingDown = false;
      let elapsed = 0.0;

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (results.faceLandmarks && results.faceLandmarks.length > 0) {
        const faceLandmarks = results.faceLandmarks[0];

        // Process landmarks in JS engine
        const detection = detectorRef.current.processLandmarks(faceLandmarks);
        currentEar = detection.smoothedEar;
        isDrowsy = detection.isDrowsy;
        isLookingDown = detection.isLookingDown;
        elapsed = detection.elapsedClosedTime;

        // Sound trigger responses
        if (isDrowsy) {
          alarmRef.current.play();
        } else {
          alarmRef.current.stop();
        }

        // Draw Eye Contour Boundaries
        drawEyeContour(ctx, faceLandmarks, DrowsinessDetector.LEFT_EYE_CONTOUR, isDrowsy, isLookingDown, elapsed);
        drawEyeContour(ctx, faceLandmarks, DrowsinessDetector.RIGHT_EYE_CONTOUR, isDrowsy, isLookingDown, elapsed);
      } else {
        // Stop audio when no face is present
        alarmRef.current.stop();
      }

      // Record EAR history points
      earHistoryRef.current.push(currentEar);
      if (earHistoryRef.current.length > 100) {
        earHistoryRef.current.shift();
      }

      // Draw historical telemetry timeline chart
      drawTelemetryChart(earHistoryRef.current, detectorRef.current.earThreshold);

      // Sync metrics state
      setMetrics({
        ear: currentEar,
        threshold: detectorRef.current.earThreshold,
        timeThreshold: detectorRef.current.timeThreshold,
        elapsed: elapsed,
        isDrowsy: isDrowsy,
        isLookingDown: isLookingDown,
        baselineEar: detectorRef.current.baselineEar,
        isCalibrating: detectorRef.current.isCalibrating
      });

      // Maintain dynamic calibration sliders synced
      if (detectorRef.current.isCalibrating) {
        setEarThreshSlider(detectorRef.current.earThreshold);
      }
    } catch (err) {
      console.error("Frame inference error:", err);
    }

    if (activeStreamRef.current) {
      animationFrameIdRef.current = requestAnimationFrame(inferenceLoop);
    }
  };

  // Draw eye outline paths on canvas
  const drawEyeContour = (ctx, landmarks, indices, isDrowsy, isLookingDown, elapsed) => {
    let color = "rgba(16, 185, 129, 0.9)"; // Emerald Green (OK)
    let width = 2;

    if (isDrowsy) {
      color = "rgba(239, 68, 68, 0.95)"; // Intense Red (Drowsy)
      width = 3.5;
    } else if (isLookingDown) {
      color = "rgba(6, 182, 212, 0.9)"; // Cyber Cyan (Looking Down)
      width = 2.5;
    } else if (elapsed > 0) {
      color = "rgba(245, 158, 11, 0.9)"; // Warning Amber (Closing)
      width = 3;
    }

    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    indices.forEach((idx, i) => {
      const pt = landmarks[idx];
      const x = pt.x * ctx.canvas.width;
      const y = pt.y * ctx.canvas.height;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });

    ctx.closePath();
    ctx.stroke();

    // Draw coordinate dots on computing landmarks
    ctx.fillStyle = color;
    indices.forEach(idx => {
      const pt = landmarks[idx];
      const x = pt.x * ctx.canvas.width;
      const y = pt.y * ctx.canvas.height;
      ctx.beginPath();
      ctx.arc(x, y, 1.5, 0, 2 * Math.PI);
      ctx.fill();
    });
  };

  // Draw the customized EAR line graph
  const drawTelemetryChart = (history, threshold) => {
    const canvas = chartCanvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const padTop = 10;
    const padBottom = 10;
    const activeHeight = canvas.height - padTop - padBottom;

    // Draw Grid Coordinates
    ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
    ctx.lineWidth = 1;
    for (let i = 1; i <= 3; i++) {
      const y = padTop + (activeHeight * i) / 4;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
      ctx.stroke();
    }

    if (history.length === 0) return;

    // 1. Draw EAR History Line & Gradient Area
    ctx.beginPath();
    history.forEach((val, i) => {
      const x = (i / 99) * canvas.width;
      // Map EAR range [0.0, 0.4] to height space
      const ratio = Math.min(Math.max(val / 0.4, 0.0), 1.0);
      const y = padTop + activeHeight * (1.0 - ratio);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });

    // Stroke EAR line
    ctx.strokeStyle = "rgba(99, 102, 241, 0.85)"; // Indigo
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Draw gradient filled area under line
    if (history.length > 1) {
      const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height);
      gradient.addColorStop(0, "rgba(99, 102, 241, 0.25)");
      gradient.addColorStop(1, "rgba(99, 102, 241, 0.00)");

      ctx.lineTo((history.length - 1) / 99 * canvas.width, canvas.height);
      ctx.lineTo(0, canvas.height);
      ctx.closePath();
      ctx.fillStyle = gradient;
      ctx.fill();
    }

    // 2. Draw Dash Threshold Line
    const threshRatio = Math.min(Math.max(threshold / 0.4, 0.0), 1.0);
    const threshY = padTop + activeHeight * (1.0 - threshRatio);

    ctx.beginPath();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = "rgba(239, 68, 68, 0.75)"; // Red Alert line
    ctx.lineWidth = 1.5;
    ctx.moveTo(0, threshY);
    ctx.lineTo(canvas.width, threshY);
    ctx.stroke();
    ctx.setLineDash([]); // Reset
  };

  // Calibration action handler
  const handleCalibrate = () => {
    if (!isCameraActive || !detectorRef.current) return;
    
    // Unlock browser audio autoplay restrictions on user click action
    if (alarmRef.current) {
      alarmRef.current.init();
    }
    
    detectorRef.current.triggerCalibration();
  };

  // Reset defaults handler
  const handleReset = () => {
    if (detectorRef.current) {
      detectorRef.current.resetToDefaults();
      setEarThreshSlider(detectorRef.current.defaultThreshold);
      setTimeThreshSlider(detectorRef.current.defaultTimeThreshold);
      
      // Unlock browser audio autoplay restrictions on user click action
      if (alarmRef.current) {
        alarmRef.current.init();
      }
      
      setMetrics(prev => ({
        ...prev,
        threshold: detectorRef.current.defaultThreshold,
        timeThreshold: detectorRef.current.defaultTimeThreshold,
        baselineEar: null
      }));
    }
  };

  return (
    <div className="min-h-screen flex flex-col p-4 md:p-8 justify-center items-center">
      {/* 🚀 Dynamic Loader Overlay on start */}
      {isLoading && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#070a13]">
          <div className="relative mb-6">
            <div className="w-16 h-16 rounded-full border-4 border-indigo-500/20 border-t-indigo-500 animate-spin"></div>
            <Sparkles className="w-6 h-6 text-indigo-400 absolute inset-0 m-auto animate-pulse" />
          </div>
          <h2 className="text-xl font-semibold text-gray-200 tracking-wide mb-2">
            Loading Cognitive Vision System
          </h2>
          <p className="text-sm text-gray-400 font-mono animate-pulse">{loadingStep}</p>
        </div>
      )}

      {/* Main Container Dashboard */}
      <div className="w-full max-w-6xl flex flex-col gap-6">
        
        {/* Header Section */}
        <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-indigo-500/10">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/10 flex items-center justify-center border border-indigo-500/20">
              <Eye className="w-6 h-6 text-indigo-400 animate-pulse" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight bg-gradient-to-r from-gray-100 via-gray-300 to-gray-500 bg-clip-text text-transparent">
                Real-Time Drowsiness Detector
              </h1>
              <p className="text-xs text-gray-400">
                Cognitive Edge Neural Monitoring Dashboard (WASM Powered)
              </p>
            </div>
          </div>

          {/* Quick status badge */}
          <div className="flex items-center gap-2">
            <div className={`w-2.5 h-2.5 rounded-full ${isCameraActive ? 'bg-emerald-500 animate-ping' : 'bg-gray-600'}`}></div>
            <span className="text-xs font-mono text-gray-300 uppercase tracking-widest">
              {isCameraActive ? 'Camera Active' : 'System Dormant'}
            </span>
          </div>
        </header>

        {/* Core Workspace Panels */}
        <main className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          
          {/* Left Column: Webcam & Canvas Viewport (7 grid slots) */}
          <section className="lg:col-span-7 flex flex-col gap-4">
            <div className="relative w-full aspect-video rounded-2xl overflow-hidden glass-panel border border-indigo-500/15 flex items-center justify-center bg-slate-950/30">
              
              {/* Invisible Video Element */}
              <video
                ref={videoRef}
                className="absolute inset-0 w-full h-full object-cover scale-x-[-1]"
                muted
                playsInline
              />

              {/* Glowing Interactive Canvas Overlay */}
              <canvas
                ref={canvasRef}
                className="absolute inset-0 w-full h-full object-cover scale-x-[-1] z-10"
              />

              {/* No Camera Prompt Screen */}
              {!isCameraActive && (
                <div className="flex flex-col items-center gap-4 text-center p-6 z-20">
                  <div className="w-16 h-16 rounded-2xl bg-indigo-950/30 flex items-center justify-center border border-indigo-500/20 shadow-inner">
                    <Eye className="w-8 h-8 text-indigo-500/60" />
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold text-gray-200">Initialize Vision Node</h3>
                    <p className="text-sm text-gray-400 mt-1 max-w-sm">
                      Please activate your local camera stream to begin real-time face mesh analysis and fatigue tracking.
                    </p>
                  </div>
                  <button
                    onClick={startCamera}
                    className="mt-2 px-6 py-3 bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 text-sm font-semibold rounded-xl text-white shadow-lg transition-all duration-200 flex items-center gap-2 hover:scale-[1.02] active:scale-[0.98] border border-indigo-400/20"
                  >
                    <Play className="w-4 h-4 fill-white" /> Start Monitoring
                  </button>
                </div>
              )}

              {/* Camera Active Controls HUD overlay inside camera viewport */}
              {isCameraActive && (
                <div className="absolute bottom-4 left-4 z-30 flex gap-2">
                  <button
                    onClick={stopCamera}
                    className="px-4 py-2 bg-red-500/25 hover:bg-red-500/35 border border-red-500/35 text-red-200 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 fill-red-300" /> Stop Node
                  </button>
                </div>
              )}

              {/* BIG DANGER DROWSY OVERLAY SCREEN (PULSING CRIMSON RED) */}
              {metrics.isDrowsy && (
                <div className="absolute inset-0 z-30 bg-red-950/50 backdrop-blur-[2px] flex items-center justify-center border-4 border-red-500/70 animate-pulse">
                  <div className="flex flex-col items-center gap-4 text-center p-8 bg-black/70 rounded-2xl border border-red-500/40 shadow-2xl max-w-sm">
                    <div className="w-14 h-14 rounded-full bg-red-500/20 flex items-center justify-center border border-red-500/40 animate-ping">
                      <Bell className="w-7 h-7 text-red-400" />
                    </div>
                    <div className="pulse-warning-text">
                      <h2 className="text-2xl font-black text-red-500 tracking-wider">
                        DROWSINESS ALERT!
                      </h2>
                      <p className="text-lg font-bold text-red-400 mt-1 uppercase">
                        Wake Up Immediately
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Quick status bar display */}
            <div className="flex justify-between items-center px-4 py-3 rounded-xl glass-panel border border-indigo-500/10 bg-indigo-950/5">
              <span className="text-xs text-gray-400 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-indigo-400" /> Model: Face Mesh v1
              </span>
              <span className="text-xs text-gray-400 font-mono">
                Status: {metrics.isDrowsy ? 'ALERT ACTIVE' : metrics.isLookingDown ? 'LOOKING DOWN' : isCameraActive ? 'TRACKING' : 'IDLE'}
              </span>
            </div>
          </section>

          {/* Right Column: Telemetry & Controls Dashboard (5 grid slots) */}
          <section className="lg:col-span-5 flex flex-col gap-6">
            
            {/* Live Indicator Card (Glowing borders based on state) */}
            <div className={`p-6 rounded-2xl glass-panel transition-all duration-300 ${
              metrics.isDrowsy ? 'glow-red' : metrics.isLookingDown ? 'glow-cyan' : metrics.elapsed > 0 ? 'glow-orange' : 'glow-green'
            }`}>
              <div className="flex justify-between items-start mb-4">
                <div>
                  <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-widest font-mono">
                    System status
                  </h3>
                  <span className={`text-xl font-bold tracking-wide mt-1 block uppercase ${
                    metrics.isDrowsy ? 'text-red-400' : metrics.isLookingDown ? 'text-cyan-400' : metrics.elapsed > 0 ? 'text-amber-400' : 'text-emerald-400'
                  }`}>
                    {metrics.isCalibrating ? 'Calibrating...' : metrics.isDrowsy ? 'FATIGUE CRITICAL' : metrics.isLookingDown ? 'LOOKING DOWN (PAUSED)' : isCameraActive ? 'SYSTEM ACTIVE' : 'Awaiting Connection'}
                  </span>
                </div>
                <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                  metrics.isDrowsy ? 'bg-red-500/10' : metrics.isLookingDown ? 'bg-cyan-500/10' : 'bg-emerald-500/10'
                }`}>
                  {metrics.isDrowsy ? (
                    <Bell className="w-5 h-5 text-red-400" />
                  ) : metrics.isLookingDown ? (
                    <Zap className="w-5 h-5 text-cyan-400" />
                  ) : (
                    <Shield className="w-5 h-5 text-emerald-400" />
                  )}
                </div>
              </div>

              {/* Timer Progress display */}
              <div className="mt-6 pt-4 border-t border-indigo-500/10">
                <div className="flex justify-between items-center text-xs text-gray-300 mb-1.5">
                  <span className="font-mono">Fatigue timer</span>
                  <span className="font-mono font-semibold">
                    {metrics.elapsed.toFixed(1)}s / {metrics.timeThreshold.toFixed(1)}s
                  </span>
                </div>
                <div className="w-full h-2.5 rounded-full bg-slate-900 overflow-hidden relative">
                  <div
                    className={`h-full rounded-full transition-all duration-100 ${
                      metrics.isDrowsy ? 'bg-red-500' : metrics.elapsed > 0 ? 'bg-amber-500' : 'bg-indigo-500'
                    }`}
                    style={{ width: `${Math.min((metrics.elapsed / metrics.timeThreshold) * 100, 100)}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Live Numerical Telemetry Card */}
            <div className="p-6 rounded-2xl glass-panel flex flex-col gap-6">
              <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-widest font-mono flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-indigo-400" /> Real-time telemetry
              </h3>

              {/* EAR Telemetry Ring & Numbers */}
              <div className="grid grid-cols-2 gap-4 items-center">
                <div className="flex flex-col">
                  <span className="text-xs text-gray-400">Eye Aspect Ratio (EAR)</span>
                  <span className="text-3xl font-black text-gray-100 font-mono tracking-tight mt-0.5">
                    {metrics.ear.toFixed(3)}
                  </span>
                </div>
                <div className="flex flex-col border-l border-indigo-500/10 pl-4">
                  <span className="text-xs text-gray-400">Active Threshold</span>
                  <span className="text-3xl font-black text-indigo-400 font-mono tracking-tight mt-0.5">
                    {metrics.threshold.toFixed(3)}
                  </span>
                </div>
              </div>

              {/* Real-time canvas line chart */}
              <div className="flex flex-col gap-2">
                <div className="flex justify-between items-center text-xxs text-gray-400 font-mono">
                  <span>EAR HISTORY (100 FRAMES)</span>
                  <span className="text-red-400 flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-red-400 inline-block"></span> Threshold
                  </span>
                </div>
                <div className="w-full h-24 rounded-xl overflow-hidden bg-slate-950/40 border border-indigo-500/10 p-1">
                  <canvas ref={chartCanvasRef} className="w-full h-full" width={400} height={90} />
                </div>
              </div>
            </div>

            {/* Dynamic Controls Sliders & Calibration Panel */}
            <div className="p-6 rounded-2xl glass-panel flex flex-col gap-6">
              <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-widest font-mono flex items-center gap-1.5">
                <Settings className="w-4 h-4 text-indigo-400" /> Custom calibration
              </h3>

              {/* Dynamic Calibration trigger */}
              <div className="flex gap-2">
                <button
                  disabled={!isCameraActive}
                  onClick={handleCalibrate}
                  className={`flex-1 py-3 px-4 rounded-xl text-xs font-semibold transition-all flex items-center justify-center gap-1.5 border border-indigo-400/25 ${
                    isCameraActive
                      ? 'bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 hover:scale-[1.02] cursor-pointer text-white shadow-lg active:scale-[0.98]'
                      : 'bg-indigo-950/20 text-gray-500 border-indigo-950/30 cursor-not-allowed'
                  }`}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${metrics.isCalibrating ? 'animate-spin' : ''}`} />
                  {metrics.isCalibrating ? "Sampling Open Eyes..." : "Calibrate Open Baseline"}
                </button>
                <button
                  onClick={handleReset}
                  className="px-4 py-3 rounded-xl border border-indigo-500/15 hover:border-indigo-400/30 bg-indigo-950/10 hover:bg-indigo-950/20 text-gray-300 text-xs font-semibold transition-colors cursor-pointer"
                >
                  Reset
                </button>
              </div>

              {/* Slider 1: EAR Threshold */}
              <div className="flex flex-col gap-2 mt-2">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-gray-400">Manual EAR Threshold</span>
                  <span className="font-mono text-indigo-400 font-semibold">{earThreshSlider.toFixed(3)}</span>
                </div>
                <input
                  type="range"
                  min="0.10"
                  max="0.30"
                  step="0.005"
                  value={earThreshSlider}
                  disabled={metrics.isCalibrating}
                  onChange={(e) => setEarThreshSlider(parseFloat(e.target.value))}
                  className="w-full accent-indigo-500 h-1.5 bg-slate-900 rounded-lg cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                />
                <span className="text-xxs text-gray-500 leading-tight">
                  Adjust lower if alarms trigger too easily, or higher for quicker alerts.
                </span>
              </div>

              {/* Slider 2: Normal Time Delay */}
              <div className="flex flex-col gap-2">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-gray-400">Manual Closed Alert Delay</span>
                  <span className="font-mono text-indigo-400 font-semibold">{timeThreshSlider.toFixed(1)}s</span>
                </div>
                <input
                  type="range"
                  min="1.0"
                  max="5.0"
                  step="0.5"
                  value={timeThreshSlider}
                  disabled={metrics.isCalibrating}
                  onChange={(e) => setTimeThreshSlider(parseFloat(e.target.value))}
                  className="w-full accent-indigo-500 h-1.5 bg-slate-900 rounded-lg cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                />
                <span className="text-xxs text-gray-500 leading-tight">
                  Time in seconds eyes must remain closed before triggering the alarm.
                </span>
              </div>
            </div>

          </section>
        </main>

        {/* Footer Guidance Section */}
        <footer className="text-center py-4 border-t border-indigo-500/10">
          <p className="text-xs text-gray-500">
            Powered by next.js, Tailwind CSS, Google MediaPipe, and Web Audio API. Built with Antigravity pairing.
          </p>
        </footer>
      </div>
    </div>
  );
}
