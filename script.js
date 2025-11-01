(function () {
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const levelVideo = document.getElementById('levelVideo');
  const endScreen = document.getElementById('endScreen');
  const endScoreEl = document.getElementById('endScore');
  const endTargetEl = document.getElementById('endTarget');
  const endContinueBtn = document.getElementById('endContinue');

  const WIDTH = canvas.width;
  const HEIGHT = canvas.height;
  // Debug and hitbox tuning
  const DEBUG = { showHitboxes: true };
  const HITBOX_SCALE = 0.85; // shrink bird collision circle slightly
  const PIPE_PADDING = 4;    // require deeper overlap into pipe to count as hit

  // Difficulty configuration
  const DIFFICULTIES = {
    easy: {
      gravity: 1000,
      flapVelocity: -380,
      pipeSpeed: 90,
      pipeGap: 280,
      pipeWidth: 120,
      pipeSpawnMs: 1900,
    },
    medium: {
      gravity: 1200,
      flapVelocity: -360,
      pipeSpeed: 130,
      pipeGap: 220,
      pipeWidth: 120,
      pipeSpawnMs: 1600,
    },
    hard: {
      gravity: 1350,
      flapVelocity: -340,
      pipeSpeed: 160,
      pipeGap: 180,
      pipeWidth: 120,
      pipeSpawnMs: 1400,
    },
  };
  let level = 'easy';
  let CFG = { ...DIFFICULTIES[level] };
  // Dynamic target per round: base + increment*(round-1)
  const BASE_TARGETS = { easy: 5, medium: 10, hard: 15 };
  const TARGET_INC = { easy: 2, medium: 3, hard: 4 };
  let round = 1;
  function currentTarget() { return BASE_TARGETS[level] + TARGET_INC[level] * (round - 1); }

  let started = false;
  let gameOver = false;
  let levelComplete = false;
  let levelCompletePending = false;
  let celebrating = false;
  let celebrationTimer = 0;
  const CELEBRATE_MS = 1800;
  const confetti = [];
  // Completion video rotation: alternate between level 1 and level 2 videos
  const COMPLETION_VIDEOS = [
    'WhatsApp Video 2025-11-01 at 13.59.10_da95cc07.mp4', // level 1 (easy)
    'WhatsApp Video 2025-11-01 at 13.37.23_32e39067.mp4', // level 2 (medium)
  ];
  let videoCycleIndex = 0;
  function nextCompletionVideo() {
    const src = COMPLETION_VIDEOS[videoCycleIndex];
    videoCycleIndex = (videoCycleIndex + 1) % COMPLETION_VIDEOS.length;
    return src;
  }
  // Post-video resume countdown
  let resumePending = false;
  let resumeTimer = 0;
  const RESUME_MS = 3000; // milliseconds
  // Start transition (PNG -> bird)
  let startingTransition = false;
  let startAnimTimer = 0;
  const START_ANIM_MS = 1000;
  let score = 0;
  let lastTime = 0;
  let spawnTimer = 0;

  const bird = { x: 80, y: HEIGHT / 2, r: 20, vy: 0 };
  const pipes = [];

  // Assets: obstacle image and background music
  const obstacleImg = new Image();
  obstacleImg.src = 'dinakar.png';
  let obstacleReady = false;
  obstacleImg.onload = () => { obstacleReady = true; };

  // Bird image replacement
  const birdImg = new Image();
  birdImg.src = 'WhatsApp_Image_2025-11-01_at_14.05.12_01973317-removebg-preview.png';
  let birdReady = false;
  birdImg.onload = () => { birdReady = true; };

  // Background image (prefer gg.png, fallback to gg.jpg if missing)
  const bgImg = new Image();
  let bgReady = false;
  bgImg.onload = () => { bgReady = true; };
  bgImg.onerror = () => {
    if (bgImg.src.endsWith('gg.png')) {
      bgImg.src = 'gg.jpg';
    }
  };
  bgImg.src = 'gg.png';

  const bgm = new Audio('Rivvuna-Egire-Guvva-Male_[cut_25sec].mp3');
  bgm.loop = true;
  bgm.volume = 0.7;

  // Game-over clip (plays when hitting obstacle)
  const deathSfx = new Audio('WhatsApp Audio 2025-11-01 at 13.20.10_f48c349a.dat_[cut_3sec].mp3');
  deathSfx.loop = false;
  deathSfx.volume = 1.0;

  function reset() {
    started = false;
    gameOver = false;
    gameOverReason = null;
    levelComplete = false;
    celebrating = false;
    celebrationTimer = 0;
    confetti.length = 0;
    startingTransition = false;
    startAnimTimer = 0;
    resumePending = false;
    resumeTimer = 0;
    score = 0;
    lastTime = 0;
    spawnTimer = 0;
    bird.x = 80;
    bird.y = HEIGHT / 2;
    bird.vy = 0;
    pipes.length = 0;
    // Stop any playing death clip
    try { deathSfx.pause(); deathSfx.currentTime = 0; } catch {}
    // Hide and stop level video if showing
    try {
      if (levelVideo) { levelVideo.pause(); levelVideo.style.display = 'none'; }
    } catch {}
    // Hide end screen if showing
    try { if (endScreen) { endScreen.style.display = 'none'; } } catch {}
  }

  let gameOverReason = null; // 'obstacle' | 'boundary' | null
  function setGameOver(reason) {
    if (gameOver) return;
    gameOver = true;
    gameOverReason = reason;
    // Stop background music
    try { bgm.pause(); } catch {}
    // Play death clip for both obstacle and boundary collisions
    try { deathSfx.currentTime = 0; deathSfx.play(); } catch {}
  }

  function applyLevel(newLevel) {
    level = newLevel;
    CFG = { ...DIFFICULTIES[level] };
    round = 1; // reset round when switching levels
    reset();
  }

  function spawnPipe() {
    const minTop = 40;
    const minBottom = 40;
    const maxTop = HEIGHT - CFG.pipeGap - minBottom;
    const topHeight = Math.floor(minTop + Math.random() * (maxTop - minTop));
    const bottomHeight = HEIGHT - topHeight - CFG.pipeGap;
    pipes.push({ x: WIDTH + 20, topHeight, bottomHeight, width: CFG.pipeWidth, scored: false });
  }

  function update(dt) {
    // Handle resume countdown even while not started
    if (resumePending) {
      resumeTimer += dt * 1000;
      if (resumeTimer >= RESUME_MS) {
        resumePending = false;
        started = true;
        lastTime = 0; // avoid dt spike at resume
      }
      return;
    }
    // Handle start transition (PNG -> bird)
    if (startingTransition) {
      startAnimTimer += dt * 1000;
      if (startAnimTimer >= START_ANIM_MS) {
        startingTransition = false;
        started = true;
        lastTime = 0;
      }
      return;
    }
    if (!started || gameOver || levelComplete) return;
    // During celebration, update confetti only
    if (levelCompletePending && celebrating) {
      updateCelebration(dt);
      return;
    }

    bird.vy += CFG.gravity * dt;
    bird.y += bird.vy * dt;

    spawnTimer += dt * 1000;
    if (spawnTimer >= CFG.pipeSpawnMs) {
      spawnTimer = 0;
      spawnPipe();
    }

    for (let i = pipes.length - 1; i >= 0; i--) {
      const p = pipes[i];
      p.x -= CFG.pipeSpeed * dt;
      if (p.x + p.width < 0) pipes.splice(i, 1);
    }

    const rr = bird.r * HITBOX_SCALE;
    for (const p of pipes) {
      const inX = bird.x + rr > p.x && bird.x - rr < p.x + p.width;
      if (inX) {
        const hitsTop = bird.y - rr < (p.topHeight - PIPE_PADDING);
        const hitsBottom = bird.y + rr > (HEIGHT - p.bottomHeight + PIPE_PADDING);
        if (hitsTop || hitsBottom) setGameOver('obstacle');
      }
      if (!p.scored && p.x + p.width < bird.x - bird.r) {
        p.scored = true;
        score += 1;
      }
    }

    if (bird.y - rr <= 0 || bird.y + rr >= HEIGHT) setGameOver('boundary');

    // Check level completion -> start celebration automatically
    if (!levelComplete && !levelCompletePending && score >= currentTarget()) {
      startCelebration();
    }
  }

  function startCelebration() {
    levelCompletePending = true;
    celebrating = true;
    celebrationTimer = 0;
    try { bgm.pause(); } catch {}
    // Generate confetti particles
    const colors = ['#f43f5e', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6'];
    const n = 80;
    confetti.length = 0;
    for (let i = 0; i < n; i++) {
      confetti.push({
        x: Math.random() * WIDTH,
        y: -20 - Math.random() * 100,
        vx: (Math.random() - 0.5) * 140,
        vy: 120 + Math.random() * 280,
        size: 3 + Math.random() * 4,
        rotation: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 6,
        color: colors[Math.floor(Math.random() * colors.length)],
        life: 2.5 + Math.random() * 1.5,
      });
    }
  }

  function updateCelebration(dt) {
    celebrationTimer += dt * 1000;
    for (const p of confetti) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 500 * dt * 0.4; // gentle gravity
      p.rotation += p.vr * dt;
      p.life -= dt;
    }
    // Remove dead particles
    for (let i = confetti.length - 1; i >= 0; i--) {
      if (confetti[i].life <= 0 || confetti[i].y > HEIGHT + 40) confetti.splice(i, 1);
    }
    if (celebrationTimer >= CELEBRATE_MS) {
      triggerLevelComplete();
    }
  }

  function triggerLevelComplete() {
    if (levelComplete) return;
    levelCompletePending = false;
    celebrating = false;
    levelComplete = true;
    // Pause background music
    try { bgm.pause(); } catch {}
    // Show and play overlay video
    if (levelVideo) {
      // Use alternating sequence; medium level uses the provided new video
      levelVideo.src = nextCompletionVideo();
      levelVideo.style.display = 'block';
      levelVideo.currentTime = 0;
      levelVideo.play().catch(() => {});
      levelVideo.onended = () => {
        levelVideo.style.display = 'none';
        // Advance to next round and start short countdown before resuming
        round += 1;
        levelComplete = false;
        // Reset per-round progress to 1
        score = 1;
        resumePending = true;
        resumeTimer = 0;
        started = false;
        // Play background music during countdown
        bgm.play().catch(() => {});
      };
    }
  }

  function drawBackground() {
    if (bgReady) {
      // Draw background with object-fit: cover
      const scale = Math.max(WIDTH / bgImg.width, HEIGHT / bgImg.height);
      const drawW = bgImg.width * scale;
      const drawH = bgImg.height * scale;
      const dx = (WIDTH - drawW) / 2;
      const dy = (HEIGHT - drawH) / 2;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(bgImg, dx, dy, drawW, drawH);
    } else {
      // Fallback gradient while image loads
      ctx.fillStyle = '#8fd4ff';
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
  }

  function drawPipes() {
    // Helper: draw image with object-fit: cover into rect (no tiling)
    function drawImageCover(img, x, y, w, h) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      const scale = Math.max(w / img.width, h / img.height);
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      const dx = x + (w - drawW) / 2;
      const dy = y + (h - drawH) / 2;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(img, dx, dy, drawW, drawH);
      ctx.restore();
    }

    for (const p of pipes) {
      if (obstacleReady) {
        drawImageCover(obstacleImg, p.x, 0, p.width, p.topHeight);
        drawImageCover(obstacleImg, p.x, HEIGHT - p.bottomHeight, p.width, p.bottomHeight);
        // Removed border to avoid visible bounding boxes
      } else {
        ctx.fillStyle = '#3ba745';
        ctx.fillRect(p.x, 0, p.width, p.topHeight);
        ctx.fillRect(p.x, HEIGHT - p.bottomHeight, p.width, p.bottomHeight);
      }
    }
  }

  function drawBird() {
    ctx.save();
    ctx.translate(bird.x, bird.y);
    const angle = Math.max(-0.5, Math.min(0.5, bird.vy / 600));
    ctx.rotate(angle);
    if (birdReady) {
      const targetW = bird.r * 2;
      const targetH = bird.r * 2;
      const scale = Math.max(targetW / birdImg.width, targetH / birdImg.height);
      const drawW = birdImg.width * scale;
      const drawH = birdImg.height * scale;
      ctx.drawImage(birdImg, -drawW / 2, -drawH / 2, drawW, drawH);
    } else {
      ctx.fillStyle = '#ffd24d';
      ctx.beginPath();
      ctx.arc(0, 0, bird.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawHUD() {
    if (resumePending) drawCountdown();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(score), WIDTH / 2, 50);

    // Progress bar with END marker
    const target = currentTarget();
    const ratio = Math.min(1, score / target);
    const barX = 12, barY = 60, barW = WIDTH - 24, barH = 8;
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.fillRect(barX, barY, barW, barH);
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(barX, barY, Math.max(0, barW * ratio), barH);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = '12px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('END', barX + barW, barY - 4);

    ctx.font = '16px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillText(`Round: ${round}  •  Progress: ${score}/${target}`, 12, HEIGHT - 56);
    ctx.fillText('Space/Click/Tap to flap  •  B: hitboxes', 12, HEIGHT - 16);
    ctx.fillText(`Level: ${level} (Press 1/2/3)`, 12, HEIGHT - 36);

    if (!started && !resumePending && !startingTransition) {
      ctx.textAlign = 'center';
      // Title
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 36px system-ui, sans-serif';
      ctx.fillText('Kondal', WIDTH / 2, HEIGHT / 2 - 90);
      // Bird photo above the title area
      if (birdReady) {
        const targetSize = 140;
        const scale = Math.max(targetSize / birdImg.width, targetSize / birdImg.height);
        const drawW = birdImg.width * scale;
        const drawH = birdImg.height * scale;
        ctx.drawImage(birdImg, WIDTH / 2 - drawW / 2, HEIGHT / 2 - 180 - drawH / 2, drawW, drawH);
      } else {
        ctx.fillStyle = '#ffd24d';
        ctx.beginPath();
        ctx.arc(WIDTH / 2, HEIGHT / 2 - 180, 60, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
      }
      // Thanks note and enjoy
      ctx.font = '18px system-ui, sans-serif';
      ctx.fillText('Thanks Kondal — enjoy the game!', WIDTH / 2, HEIGHT / 2 - 52);
      // Start instructions
      ctx.font = 'bold 22px system-ui, sans-serif';
      ctx.fillText('Press Space, Click, or Tap to start', WIDTH / 2, HEIGHT / 2 - 10);
      // Level selection
      ctx.font = '18px system-ui, sans-serif';
      ctx.fillText('Choose Level: 1=Easy  2=Medium  3=Hard', WIDTH / 2, HEIGHT / 2 + 20);
    }

    if (gameOver) {
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.fillRect(0, 0, WIDTH, HEIGHT);
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.font = 'bold 28px system-ui, sans-serif';
      ctx.fillText('Game Over', WIDTH / 2, HEIGHT / 2 - 10);
      ctx.font = '18px system-ui, sans-serif';
      ctx.fillText('Press Space/Click/Tap to restart', WIDTH / 2, HEIGHT / 2 + 24);
    }
  }

  function draw() {
    drawBackground();
    drawPipes();
    if (startingTransition) { drawStartTransition(); } else { drawBird(); }
    if (celebrating) drawCelebration();
    if (DEBUG.showHitboxes) drawDebug();
    drawHUD();
  }

  function drawCelebration() {
    ctx.save();
    for (const p of confetti) {
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    ctx.restore();
  }
  function drawStartTransition() {
    if (!birdReady) return;
    const startCX = WIDTH / 2;
    const startCY = HEIGHT / 2 - 180;
    const targetSize = 140;
    const initScale = Math.max(targetSize / birdImg.width, targetSize / birdImg.height);
    const initW = birdImg.width * initScale;
    const initH = birdImg.height * initScale;

    const finalSize = bird.r * 2;
    const finalScale = Math.max(finalSize / birdImg.width, finalSize / birdImg.height);
    const finalW = birdImg.width * finalScale;
    const finalH = birdImg.height * finalScale;

    const tt = Math.min(1, Math.max(0, startAnimTimer / START_ANIM_MS));
    const t = tt * tt * (3 - 2 * tt); // smoothstep easing
    const cx = startCX + (bird.x - startCX) * t;
    const cy = startCY + (bird.y - startCY) * t;
    const w = initW + (finalW - initW) * t;
    const h = initH + (finalH - initH) * t;

    ctx.save();
    ctx.globalAlpha = 1.0;
    ctx.drawImage(birdImg, cx - w / 2, cy - h / 2, w, h);
    ctx.restore();
  }
  function drawCountdown() {
    const remainingMs = Math.max(0, RESUME_MS - resumeTimer);
    const remainingSec = Math.ceil(remainingMs / 1000);
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = 'bold 42px system-ui, sans-serif';
    ctx.fillText(String(remainingSec), WIDTH / 2, HEIGHT / 2);
    ctx.font = '18px system-ui, sans-serif';
    ctx.fillText('Get Ready', WIDTH / 2, HEIGHT / 2 + 28);
  }
  function drawDebug() {
    // Bird hitbox
    const rr = bird.r * HITBOX_SCALE;
    ctx.save();
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.arc(bird.x, bird.y, rr, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Pipe collision regions
    ctx.save();
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    for (const p of pipes) {
      // Top pipe collision area (reduced by PIPE_PADDING)
      const topH = Math.max(0, p.topHeight - PIPE_PADDING);
      ctx.strokeRect(p.x, 0, p.width, topH);
      // Bottom pipe collision area (shifted inward by PIPE_PADDING)
      const bottomY = HEIGHT - p.bottomHeight + PIPE_PADDING;
      const bottomH = Math.max(0, HEIGHT - bottomY);
      ctx.strokeRect(p.x, bottomY, p.width, bottomH);
    }
    ctx.restore();
  }

  function flap() {
    // Ignore input during celebration/video, start transition, and resume countdown
    if (levelCompletePending || levelComplete || startingTransition || resumePending) {
      return;
    }
    if (!started) {
      // Trigger start transition (PNG transforms into bird)
      startingTransition = true;
      startAnimTimer = 0;
      // Start background music on first user interaction (browser gesture requirement)
      bgm.play().catch(() => {});
      return;
    }
    if (gameOver) {
      reset();
      started = true;
      bgm.play().catch(() => {});
      return;
    }
    bird.vy = CFG.flapVelocity;
  }

  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') {
      e.preventDefault();
      flap();
    }
    if (e.code === 'KeyB') {
      DEBUG.showHitboxes = !DEBUG.showHitboxes;
    }
    if (e.code === 'Digit1') { applyLevel('easy'); }
    if (e.code === 'Digit2') { applyLevel('medium'); }
    if (e.code === 'Digit3') { applyLevel('hard'); }
  });
  canvas.addEventListener('mousedown', flap);
  canvas.addEventListener('touchstart', (e) => { e.preventDefault(); flap(); }, { passive: false });

  // End screen is no longer used for manual continue; video starts after celebration automatically

  function loop(ts) {
    if (!lastTime) lastTime = ts;
    const dt = Math.min(0.03, (ts - lastTime) / 1000);
    lastTime = ts;
    update(dt);
    draw();
    requestAnimationFrame(loop);
  }

  reset();
  requestAnimationFrame(loop);
})();