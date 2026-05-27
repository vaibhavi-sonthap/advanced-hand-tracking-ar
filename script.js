/**
 * Moved from inline script in index.html
 * Main logic for MediaPipe Hands AR experience
 */
const videoElement = document.querySelector('.input_video');
const bgCanvas = document.getElementById('bgCanvas');
const mainCanvas = document.getElementById('mainCanvas');
const bgCtx = bgCanvas.getContext('2d');
const ctx = mainCanvas.getContext('2d');

let width = window.innerWidth;
let height = window.innerHeight;

let time = 0;
let lastTime = performance.now();
let framesThisSecond = 0;
let lastFpsTime = performance.now();

let currentHands = []; // Latest data from MediaPipe
let handVelocities = 0; // Average hand movement speed
let hands = null;
let cameraStream = null;
let cameraFrameId = null;
let renderLoopId = null;
let isActive = false;

// Theme Config
let currentTheme = 'Rainbow';
const themes = {
    'Rainbow':   (t, index, total) => `hsl(${(t * 100 + index * (360/total)) % 360}, 100%, 60%)`,
    'Cyberpunk': (t, index, total) => (index % 2 === 0) ? '#ff003c' : '#00f0ff',
    'Lava':      (t, index, total) => `hsl(${(10 + (index * 10)) % 40}, 100%, ${50 + Math.sin(t)*10}%)`,
    'Ocean':     (t, index, total) => `hsl(${180 + (index * 20)}, 100%, 60%)`,
    'Galaxy':    (t, index, total) => `hsl(${260 + Math.sin(t*2 + index)*40}, 100%, 65%)`
};

// Physics Engines Data
let particles = [];
let ripples = [];
const FINGER_TIPS = [4, 8, 12, 16, 20];

// Matrix Background
let matrixColumns = [];
const fontSize = 16;
let maxColumns = 0;

// Audio Node References
let audioCtx = null;
let humOsc = null;
let humGain = null;

// UI Elements
const uiHands = document.getElementById('ui-hands');
const uiFps = document.getElementById('ui-fps');
const uiGesture = document.getElementById('ui-gesture');
const uiSpread = document.getElementById('ui-spread');
const uiMode = document.getElementById('ui-mode');
const uiAction = document.getElementById('ui-action');
const uiCameraStatus = document.getElementById('ui-camera-status');
const screenshotBtn = document.getElementById('screenshotBtn');
const releaseBtn = document.getElementById('releaseBtn');
const startBtn = document.getElementById('startBtn');
const homeBtn = document.getElementById('homeBtn');
const startError = document.getElementById('startError');

function showError(message) {
    startError.innerText = message;
    startError.style.opacity = '0.9';
}

function clearError() {
    startError.innerText = '';
    startError.style.opacity = '0';
}

function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    bgCanvas.width = width;
    bgCanvas.height = height;
    mainCanvas.width = width;
    mainCanvas.height = height;
    
    maxColumns = Math.floor(width / fontSize);
    matrixColumns = new Array(maxColumns).fill(1).map(() => Math.random() * height/fontSize);
}
window.addEventListener('resize', resize);
resize();

// UI Theme Switcher
document.querySelectorAll('.theme-btn[data-theme]').forEach(btn => {
    btn.addEventListener('click', (e) => {
        document.querySelectorAll('.theme-btn[data-theme]').forEach(b => b.classList.remove('active'));
        e.target.classList.add('active');
        currentTheme = e.target.getAttribute('data-theme');
        document.documentElement.style.setProperty('--accent', themes[currentTheme](0, 1, 1));
    });
});

function setCameraStatus(status) {
    if (uiCameraStatus) {
        uiCameraStatus.innerText = status;
        uiCameraStatus.classList.toggle('status-on', status === 'On');
        uiCameraStatus.classList.toggle('status-off', status !== 'On');
    }
}

function setActiveState(active) {
    isActive = active;
    const toggleBtn = document.getElementById('toggleBtn');
    toggleBtn.innerText = active ? 'Stop Experience' : 'Resume Experience';
    if (!active) {
        uiGesture.innerText = 'Paused';
        uiFps.innerText = '0';
        setCameraStatus('Off');
    } else {
        setCameraStatus('On');
    }
}

function stopAudio() {
    if (!audioCtx || !humGain) return;
    humGain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.1);
}

function releaseCamera() {
    if (cameraStream) {
        cameraStream.getTracks().forEach(track => track.stop());
        cameraStream = null;
    }
    if (videoElement) {
        videoElement.pause();
        videoElement.srcObject = null;
    }
    setCameraStatus('Off');
}

function stopExperience() {
    if (videoElement) videoElement.pause();
    if (cameraFrameId) cancelAnimationFrame(cameraFrameId);
    cameraFrameId = null;
    stopAudio();
    if (renderLoopId) cancelAnimationFrame(renderLoopId);
    renderLoopId = null;
    releaseCamera();
    setActiveState(false);
    flashAction('Camera released');
}

function returnHome() {
    stopExperience();
    clearError();
    startBtn.disabled = false;
    startBtn.innerText = 'Enter Experience';
    document.getElementById('startOverlay').classList.remove('hidden');
    document.getElementById('hud').classList.add('hidden');
    document.getElementById('themes').classList.add('hidden');
    document.getElementById('controls').classList.add('hidden');
    uiHands.innerText = '0';
    uiFps.innerText = '0';
    uiGesture.innerText = 'None';
    uiSpread.innerText = '0%';
    uiMode.innerText = 'Manual';
    uiAction.innerText = 'Idle';
    uiCameraStatus.innerText = 'Off';
    uiCameraStatus.classList.remove('status-on');
    uiCameraStatus.classList.add('status-off');
    currentHands = [];
    handTrails = [[], []];
    particles = [];
    ripples = [];
}

async function resumeExperience() {
    if (audioCtx && audioCtx.state === 'suspended') {
        await audioCtx.resume();
    }

    if (!cameraStream) {
        await initMediaPipe();
    } else if (videoElement) {
        await videoElement.play().catch(() => {});
    }

    setActiveState(true);
    if (!cameraFrameId) requestAnimationFrame(processCameraFrame);
    renderLoopId = requestAnimationFrame(renderLoop);
}

// Start button triggers AudioContext and hides overlay
startBtn.addEventListener('click', async () => {
    clearError();
    startBtn.disabled = true;
    startBtn.innerText = 'Starting...';

    try {
        await initMediaPipe();
        initAudio();

        document.getElementById('startOverlay').classList.add('hidden');
        document.getElementById('hud').classList.remove('hidden');
        document.getElementById('themes').classList.remove('hidden');
        document.getElementById('controls').classList.remove('hidden');
        setActiveState(true);
        renderLoopId = requestAnimationFrame(renderLoop);
    } catch (error) {
        if (error && error.name === 'NotAllowedError') {
            showError('Camera permission denied. Allow camera access and reload this page.');
        } else if (error && error.message) {
            showError(error.message);
        } else {
            showError('Unable to access the camera. Please make sure your browser supports camera access and try again.');
        }
        startBtn.disabled = false;
        startBtn.innerText = 'Enter Experience';
        console.error('Media initialization failed:', error);
    }
});

document.getElementById('toggleBtn').addEventListener('click', async () => {
    if (isActive) {
        stopExperience();
    } else {
        await resumeExperience();
    }
});

releaseBtn.addEventListener('click', () => {
    stopExperience();
});

homeBtn.addEventListener('click', returnHome);

screenshotBtn.addEventListener('click', captureSnapshot);

window.addEventListener('beforeunload', () => {
    releaseCamera();
    if (audioCtx && audioCtx.close) audioCtx.close();
});

function initAudio() {
    try {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        
        // Continuous Hum
        humOsc = audioCtx.createOscillator();
        humGain = audioCtx.createGain();
        
        humOsc.type = 'sine';
        humOsc.frequency.value = 100;
        
        humGain.gain.value = 0; // Mute until hands are seen
        
        humOsc.connect(humGain);
        humGain.connect(audioCtx.destination);
        humOsc.start();
    } catch(e) {
        console.error("Web Audio API failed", e);
    }
}

function triggerZap() {
    if (!audioCtx) return;
    const osc = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();
    
    // Zap sound profile
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(800, audioCtx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(40, audioCtx.currentTime + 0.1);
    
    gainNode.gain.setValueAtTime(0.5, audioCtx.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + 0.1);
    
    osc.connect(gainNode);
    gainNode.connect(audioCtx.destination);
    
    osc.start();
    osc.stop(audioCtx.currentTime + 0.15);
}

function updateHum(activeHands) {
    if (!audioCtx || !humGain) return;
    if (activeHands.length < 2) {
        humGain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.1);
        return;
    }

    const p1 = activeHands[0][8];
    const p2 = activeHands[1][8];
    const dx = p1.x - p2.x;
    const dy = p1.y - p2.y;
    const dist = Math.sqrt(dx*dx + dy*dy);
    
    const targetFreq = 100 + (1 - Math.min(dist, 1)) * 300;
    const targetVolume = 0.05 + (1 - Math.min(dist, 1)) * 0.15;
    
    humOsc.frequency.setTargetAtTime(targetFreq, audioCtx.currentTime, 0.1);
    humGain.gain.setTargetAtTime(targetVolume, audioCtx.currentTime, 0.1);
}

function getDist(p1, p2) {
    return Math.hypot(p1.x - p2.x, p1.y - p2.y);
}

function mapToCanvas(point) {
    return { x: point.x * width, y: point.y * height };
}

let lastPinchState = [false, false];
let handTrails = [[], []];
let lastSwipePosition = null;
let lastSwipeAction = 0;
const swipeThreshold = 0.15;
const swipeCooldown = 800;
const themeOrder = ['Rainbow','Cyberpunk','Lava','Ocean','Galaxy'];

function flashAction(text) {
    uiAction.innerText = text;
}

function setMode(mode) {
    uiMode.innerText = mode;
}

function changeThemeByIndex(delta) {
    const currentIndex = themeOrder.indexOf(currentTheme);
    const nextIndex = (currentIndex + delta + themeOrder.length) % themeOrder.length;
    currentTheme = themeOrder[nextIndex];
    document.querySelectorAll('.theme-btn').forEach(b => b.classList.toggle('active', b.getAttribute('data-theme') === currentTheme));
    document.documentElement.style.setProperty('--accent', themes[currentTheme](0, 1, 1));
    flashAction(`Theme: ${currentTheme}`);
}

function captureSnapshot() {
    const snapshot = document.createElement('canvas');
    snapshot.width = width;
    snapshot.height = height;
    const snapCtx = snapshot.getContext('2d');

    snapCtx.save();
    snapCtx.scale(-1, 1);
    snapCtx.drawImage(videoElement, -width, 0, width, height);
    snapCtx.restore();

    snapCtx.drawImage(bgCanvas, 0, 0, width, height);
    snapCtx.drawImage(mainCanvas, 0, 0, width, height);

    const url = snapshot.toDataURL('image/png');
    const link = document.createElement('a');
    link.download = `AR_Snapshot_${Date.now()}.png`;
    link.href = url;
    link.click();
    flashAction('Snapshot captured');
}

function detectSwipeGesture() {
    if (!currentHands.length) {
        lastSwipePosition = null;
        return;
    }

    const hand = currentHands[0];
    if (!hand || !hand[0]) return;
    const x = hand[0].x;
    const now = performance.now();

    if (lastSwipePosition !== null && now - lastSwipeAction > swipeCooldown) {
        const dx = x - lastSwipePosition;
        if (Math.abs(dx) > swipeThreshold) {
            changeThemeByIndex(dx > 0 ? 1 : -1);
            lastSwipeAction = now;
            uiGesture.innerText = dx > 0 ? 'Swipe Right' : 'Swipe Left';
        }
    }

    lastSwipePosition = x;
}

function updateTrails() {
    if (!currentHands.length) {
        handTrails = [[], []];
        return;
    }

    currentHands.forEach((hand, idx) => {
        const tip = hand[8] || hand[0];
        const p = mapToCanvas(tip);
        handTrails[idx] = handTrails[idx] || [];
        handTrails[idx].push(p);
        if (handTrails[idx].length > 24) handTrails[idx].shift();
    });
}

function drawHandTrails() {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    handTrails.forEach((trail, idx) => {
        for (let i = 1; i < trail.length; i++) {
            const start = trail[i - 1];
            const end = trail[i];
            ctx.strokeStyle = themes[currentTheme](time, idx + i, 10);
            ctx.lineWidth = 1.5;
            ctx.globalAlpha = (i / trail.length) * 0.35;
            ctx.beginPath();
            ctx.moveTo(start.x, start.y);
            ctx.lineTo(end.x, end.y);
            ctx.stroke();
        }
    });

    ctx.restore();
    ctx.globalAlpha = 1.0;
}

function detectGestures() {
    if (!currentHands.length) return;
    
    currentHands.forEach((hand, idx) => {
        const thumb = hand[4];
        const index = hand[8];
        const dist = getDist(thumb, index);
        
        const isPinching = dist < 0.05;
        
        if (isPinching && !lastPinchState[idx]) {
            const midpoint = {
                x: (thumb.x + index.x) / 2, 
                y: (thumb.y + index.y) / 2
            };
            createShockwave(mapToCanvas(midpoint), themes[currentTheme](time, 1, 1));
            triggerZap();
            uiGesture.innerText = "PINCH !";
            flashAction('Pinch Shock');
        }
        lastPinchState[idx] = isPinching;
    });

    detectSwipeGesture();

    if (currentHands[0]) {
        const spread = getDist(currentHands[0][8], currentHands[0][20]);
        let spreadPct = Math.min(Math.round(spread * 300), 100);
        uiSpread.innerText = spreadPct + '%';
        if (!lastPinchState.includes(true)) {
            uiGesture.innerText = spreadPct > 50 ? "Open Hand" : "Fist";
        }
        if (spreadPct > 65 && currentHands.length === 2) {
            setMode('Dual Control');
        } else {
            setMode('Manual');
        }
    }
}

function createParticles(pos, color, count = 3) {
    for (let i=0; i<count; i++) {
        particles.push({
            x: pos.x,
            y: pos.y,
            vx: (Math.random() - 0.5) * 8,
            vy: (Math.random() - 0.5) * 8,
            life: 1.0,
            color: color,
            size: Math.random() * 3 + 1
        });
    }
}

function createShockwave(pos, color) {
    ripples.push({
        x: pos.x,
        y: pos.y,
        radius: 0,
        maxRadius: 150 + Math.random() * 100,
        life: 1.0,
        color: color
    });
}

function drawBackground() {
    bgCtx.globalCompositeOperation = 'destination-out';
    bgCtx.fillStyle = `rgba(0, 0, 0, ${0.15 + Math.min(handVelocities*10, 0.5)})`;
    bgCtx.fillRect(0, 0, width, height);
    bgCtx.globalCompositeOperation = 'source-over';

    bgCtx.fillStyle = themes[currentTheme](time, 1, 1);
    bgCtx.font = fontSize + "px monospace";
    
    let speedMult = 1 + (handVelocities * 100);

    for (let i = 0; i < matrixColumns.length; i++) {
        if (Math.random() > 0.95) {
            const char = String.fromCharCode(0x30A0 + Math.random() * 96);
            bgCtx.fillText(char, i * fontSize, matrixColumns[i] * fontSize);
        }
        
        matrixColumns[i] += Math.random() * speedMult;
        
        if (matrixColumns[i] * fontSize > height && Math.random() > 0.9) {
            matrixColumns[i] = 0;
        }
    }
}

function updatePhysics() {
    for (let i = particles.length - 1; i >= 0; i--) {
        let p = particles[i];
        p.x += p.vx;
        p.y += p.vy;
        p.life -= 0.02;
        p.vy += 0.1;
        
        if (p.life <= 0) {
            particles.splice(i, 1);
        } else {
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
            ctx.fillStyle = p.color;
            ctx.globalAlpha = p.life;
            ctx.fill();
        }
    }
    
    for (let i = ripples.length - 1; i >= 0; i--) {
        let r = ripples[i];
        r.radius += (r.maxRadius - r.radius) * 0.1;
        r.life -= 0.03;
        
        if (r.life <= 0) {
            ripples.splice(i, 1);
        } else {
            ctx.beginPath();
            ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
            ctx.strokeStyle = r.color;
            ctx.lineWidth = 4 * r.life;
            ctx.globalAlpha = r.life;
            ctx.stroke();
        }
    }
    ctx.globalAlpha = 1.0;
}

function renderLoop(timestamp) {
    requestAnimationFrame(renderLoop);
    
    let dt = (timestamp - lastTime) / 1000;
    lastTime = timestamp;
    time += dt;

    framesThisSecond++;
    if (timestamp > lastFpsTime + 1000) {
        uiFps.innerText = framesThisSecond;
        framesThisSecond = 0;
        lastFpsTime = timestamp;
    }

    drawBackground();

    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.2)';
    ctx.fillRect(0, 0, width, height);

    ctx.globalCompositeOperation = 'screen';

    updatePhysics();
    updateTrails();
    drawHandTrails();

    if (currentHands.length > 0) {
        currentHands.forEach((hand, handIndex) => {
            const glowColor = themes[currentTheme](time, handIndex, 2);
            
            drawConnectors(ctx, hand, HAND_CONNECTIONS, {
                color: glowColor,
                lineWidth: 2
            });
            
            ctx.shadowBlur = 15;
            ctx.shadowColor = glowColor;
            
            FINGER_TIPS.forEach((tipIndex, idx) => {
                const pt = mapToCanvas(hand[tipIndex]);
                const tipCol = themes[currentTheme](time, idx, FINGER_TIPS.length);
                
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
                ctx.fillStyle = '#fff';
                ctx.fill();

                if (Math.random() > 0.6) {
                    createParticles(pt, tipCol, 1);
                }
            });
            ctx.shadowBlur = 0;
        });

        if (currentHands.length >= 2) {
            const h1 = currentHands[0];
            const h2 = currentHands[1];

            FINGER_TIPS.forEach((tipIndex, idx) => {
                const pt1 = mapToCanvas(h1[tipIndex]);
                const pt2 = mapToCanvas(h2[tipIndex]);
                const dist = getDist(pt1, pt2);
                
                const col = themes[currentTheme](time, idx, FINGER_TIPS.length);
                
                if (dist < 150 && Math.random() > 0.5) {
                    ctx.beginPath();
                    ctx.moveTo(pt1.x, pt1.y);
                    const midX = (pt1.x + pt2.x)/2 + (Math.random() - 0.5) * 50;
                    const midY = (pt1.y + pt2.y)/2 + (Math.random() - 0.5) * 50;
                    ctx.lineTo(midX, midY);
                    ctx.lineTo(pt2.x, pt2.y);
                    
                    ctx.strokeStyle = '#ffffff';
                    ctx.shadowBlur = 20;
                    ctx.shadowColor = col;
                    ctx.lineWidth = 3;
                    ctx.stroke();
                }

                ctx.beginPath();
                ctx.moveTo(pt1.x, pt1.y);
                ctx.lineTo(pt2.x, pt2.y);
                
                let grad = ctx.createLinearGradient(pt1.x, pt1.y, pt2.x, pt2.y);
                grad.addColorStop(0, themes[currentTheme](time, idx, 5));
                grad.addColorStop(0.5, themes[currentTheme](time, idx + 1, 5));
                grad.addColorStop(1, themes[currentTheme](time, idx + 2, 5));
                
                ctx.strokeStyle = grad;
                ctx.lineWidth = 4;
                ctx.shadowBlur = 10;
                ctx.shadowColor = col;
                ctx.stroke();
                ctx.shadowBlur = 0;
            });

            if (h1 && h2) {
                let allTips = FINGER_TIPS.map(t => mapToCanvas(h1[t])).concat(
                              FINGER_TIPS.map(t => mapToCanvas(h2[t])) );
                
                ctx.save();
                let cx = allTips.reduce((sum, p) => sum + p.x, 0) / 10;
                let cy = allTips.reduce((sum, p) => sum + p.y, 0) / 10;
                
                ctx.translate(cx, cy);
                ctx.rotate(time * 0.5);
                
                ctx.beginPath();
                for (let i=0; i<10; i++) {
                    const t1 = { x: allTips[i].x - cx, y: allTips[i].y - cy };
                    const t2 = { x: allTips[(i+3)%10].x - cx, y: allTips[(i+3)%10].y - cy };
                    ctx.moveTo(t1.x, t1.y);
                    ctx.lineTo(t2.x, t2.y);
                }
                ctx.strokeStyle = `rgba(255, 255, 255, 0.2)`;
                ctx.lineWidth = 1;
                ctx.stroke();
                ctx.restore();
            }
        }
        
        detectGestures();
    }
    
    ctx.globalCompositeOperation = 'source-over';
}

async function initMediaPipe() {
    // Ensure MediaPipe globals are available (works around slow CDN loads)
    try {
        await waitForGlobals(['Hands','drawConnectors','HAND_CONNECTIONS'], 10000);
    } catch (err) {
        console.error('MediaPipe scripts failed to load:', err);
        throw new Error('MediaPipe scripts failed to load. Check your internet connection or CDN availability.');
    }

    function waitForGlobals(names, timeout = 5000) {
        return new Promise((resolve, reject) => {
            const start = Date.now();
            const iv = setInterval(() => {
                const allPresent = names.every(n => typeof window[n] !== 'undefined');
                if (allPresent) {
                    clearInterval(iv);
                    resolve();
                } else if (Date.now() - start > timeout) {
                    clearInterval(iv);
                    reject(new Error('Required MediaPipe scripts did not load'));
                }
            }, 100);
        });
    }

    hands = new Hands({locateFile: (file) => {
        return `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`;
    }});

    hands.setOptions({
        maxNumHands: 2,
        modelComplexity: 1, 
        minDetectionConfidence: 0.7,
        minTrackingConfidence: 0.7
    });

    hands.onResults((results) => {
        if (!audioCtx) return;

        uiHands.innerText = results.multiHandLandmarks ? results.multiHandLandmarks.length : 0;
        
        if (currentHands.length > 0 && results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
            let vSum = 0;
            const oldP = currentHands[0][8];
            const newP = results.multiHandLandmarks[0][8];
            if (oldP && newP) {
                vSum += getDist(oldP, newP);
                handVelocities = vSum; 
            }
        } else {
            handVelocities = 0;
        }

        currentHands = results.multiHandLandmarks || [];
        updateHum(currentHands);
    });

    if (cameraStream) {
        releaseCamera();
    }

    cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { width: 1280, height: 720, facingMode: 'user' },
        audio: false
    });

    videoElement.srcObject = cameraStream;
    await videoElement.play();
    setCameraStatus('On');

    requestAnimationFrame(processCameraFrame);
}

async function processCameraFrame() {
    if (!isActive) return;
    try {
        await hands.send({image: videoElement});
    } catch (err) {
        console.warn('Frame processing failed:', err);
    }
    cameraFrameId = requestAnimationFrame(processCameraFrame);
}
