import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';

(() => {
  // The preview is self-contained: create its own modal and stylesheet so
  // users do not have to hand-edit cinema.html or cinema.js.
  if (!document.getElementById('seat-view-modal')) {
    document.body.insertAdjacentHTML('beforeend', `
      <div class="seat-view-modal" id="seat-view-modal" aria-hidden="true" role="dialog" aria-modal="true" aria-labelledby="seat-view-title">
        <div class="seat-view-dialog">
          <header class="seat-view-header">
            <div>
              <p class="seat-view-overline">CINEMATHEQUE · YOUR VIEW</p>
              <h2 class="seat-view-title" id="seat-view-title">РЯД — · МЕСТО —</h2>
              <p class="seat-view-details" id="seat-view-details">ПЕРСОНАЛЬНЫЙ ОБЗОР ИЗ КРЕСЛА</p>
            </div>
            <button class="seat-view-close" id="seat-view-close" type="button" aria-label="Закрыть просмотр"><i class="fas fa-times"></i></button>
          </header>
          <div class="seat-view-canvas" id="seat-view-canvas">
            <div class="seat-view-hint"><i class="fas fa-arrows-left-right"></i> Перетаскивай мышью, чтобы повернуть обзор</div>
          </div>
          <footer class="seat-view-toolbar">
            <div class="seat-view-controls">
              <button class="seat-view-btn" id="seat-view-left" type="button"><i class="fas fa-chevron-left"></i> Влево</button>
              <span class="seat-view-angle" id="seat-view-angle">0°</span>
              <button class="seat-view-btn" id="seat-view-right" type="button">Вправо <i class="fas fa-chevron-right"></i></button>
              <button class="seat-view-btn" id="seat-view-reset" type="button"><i class="fas fa-crosshairs"></i> Сбросить</button>
            </div>
            <button class="seat-view-btn seat-view-btn-primary" id="seat-view-person" type="button" aria-pressed="false"><i class="fas fa-user-plus"></i> Посадить зрителя впереди</button>
          </footer>
        </div>
      </div>
    `);
  }

  if (!document.querySelector('link[href*="seat-view.css"]')) {
    const styleLink = document.createElement('link');
    styleLink.rel = 'stylesheet';
    styleLink.href = 'css/seat-view.css';
    document.head.appendChild(styleLink);
  }

  const modal = document.getElementById('seat-view-modal');
  const canvasHost = document.getElementById('seat-view-canvas');
  if (!modal || !canvasHost) return;

  const state = {
    renderer: null,
    scene: null,
    camera: null,
    resizeObserver: null,
    yaw: 0,
    targetYaw: 0,
    animationFrame: 0,
    dragging: false,
    pointerX: 0,
    personVisible: false,
    person: null,
    config: null
  };

  const maxYaw = THREE.MathUtils.degToRad(50);
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  const material = (color, roughness = 0.72) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.035 });

  function addBox(parent, size, position, mat) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), mat);
    mesh.position.set(...position);
    parent.add(mesh);
    return mesh;
  }

  function createChair(x, z, highlighted = false) {
    const group = new THREE.Group();
    group.position.set(x, 0, z);
    const upholstery = material(highlighted ? 0x9c7831 : 0x302a2b);
    const trim = material(highlighted ? 0xd7b45b : 0x514342);
    const metal = material(0x171719, 0.42);

    addBox(group, [0.72, 0.16, 0.68], [0, 0.48, 0.02], upholstery);
    addBox(group, [0.72, 0.78, 0.17], [0, 0.91, 0.31], upholstery);
    addBox(group, [0.11, 0.15, 0.78], [-0.39, 0.59, 0.02], trim);
    addBox(group, [0.11, 0.15, 0.78], [0.39, 0.59, 0.02], trim);
    addBox(group, [0.09, 0.43, 0.1], [-0.29, 0.22, 0], metal);
    addBox(group, [0.09, 0.43, 0.1], [0.29, 0.22, 0], metal);

    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.27, 0.08, 16), metal);
    base.position.set(0, 0.06, 0.02);
    group.add(base);
    return group;
  }

  function createPerson(x, z) {
    const person = new THREE.Group();
    person.position.set(x, 0, z);
    const jacket = material(0x293d54);
    const skin = material(0xc58e6b);
    const hair = material(0x191719);

    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.25, 0.36, 5, 10), jacket);
    torso.position.set(0, 0.91, 0.02);
    torso.scale.set(1.05, 1, 0.78);
    person.add(torso);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 24, 18), skin);
    head.position.set(0, 1.49, -0.02);
    person.add(head);

    const hairCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.174, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.56),
      hair
    );
    hairCap.position.copy(head.position);
    person.add(hairCap);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.08, 0.16, 14), skin);
    neck.position.set(0, 1.29, 0.01);
    person.add(neck);

    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.34, 4, 8), jacket);
      arm.position.set(side * 0.25, 0.89, 0.08);
      arm.rotation.z = side * -0.16;
      person.add(arm);
    }
    return person;
  }

  function render() {
    if (state.renderer && state.scene && state.camera && modal.classList.contains('is-open')) {
      state.renderer.render(state.scene, state.camera);
    }
  }

  function setYaw(value) {
    state.targetYaw = clamp(value, -maxYaw, maxYaw);
    if (!state.animationFrame) animateYaw();
  }

  function animateYaw() {
    const difference = state.targetYaw - state.yaw;
    state.yaw += difference * 0.18;
    if (Math.abs(difference) < 0.001) state.yaw = state.targetYaw;
    const direction = new THREE.Vector3(Math.sin(state.yaw), 0, -Math.cos(state.yaw));
    const target = state.camera.position.clone().add(direction);
    target.y = state.camera.position.y - 0.02;
    state.camera.lookAt(target);

    const readout = document.getElementById('seat-view-angle');
    const degrees = Math.round(THREE.MathUtils.radToDeg(state.yaw));
    if (readout) readout.textContent = `${degrees > 0 ? '+' : ''}${degrees}°`;
    render();
    if (Math.abs(state.targetYaw - state.yaw) >= 0.001 && modal.classList.contains('is-open')) {
      state.animationFrame = requestAnimationFrame(animateYaw);
    } else {
      state.animationFrame = 0;
    }
  }

  function resize() {
    if (!state.renderer || !state.camera) return;
    const width = Math.max(1, canvasHost.clientWidth);
    const height = Math.max(1, canvasHost.clientHeight);
    state.renderer.setSize(width, height, false);
    state.camera.aspect = width / height;
    state.camera.updateProjectionMatrix();
    render();
  }

  function buildRoom(config) {
    const scene = state.scene;
    const cols = Math.max(1, Number(config.cols) || 12);
    const rows = Math.max(1, Number(config.rows) || 10);
    const roomWidth = Math.max(15, cols * 0.94 + 4);
    const roomDepth = Math.max(22, rows * 1.35 + 10);
    const screenZ = -10.5;
    const rowZ = (row) => -5.6 + (row - 1) * 1.35;
    const seatX = (seat) => (seat - (cols + 1) / 2) * 0.94;

    scene.background = new THREE.Color(0x08090d);
    scene.fog = new THREE.Fog(0x08090d, 18, 48);
    scene.add(new THREE.AmbientLight(0x8792a8, 1.25));

    const keyLight = new THREE.DirectionalLight(0xffe6bd, 1.65);
    keyLight.position.set(-5, 9, 5);
    scene.add(keyLight);

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(roomWidth, roomDepth), material(0x17181e));
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, -0.05, 1);
    scene.add(floor);

    const sideMaterial = material(0x11131b);
    const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.22, 7, roomDepth), sideMaterial);
    leftWall.position.set(-roomWidth / 2, 3.4, 1);
    scene.add(leftWall);
    const rightWall = leftWall.clone();
    rightWall.position.x = roomWidth / 2;
    scene.add(rightWall);

    const backWall = new THREE.Mesh(new THREE.BoxGeometry(roomWidth, 7, 0.24), sideMaterial);
    backWall.position.set(0, 3.4, roomDepth / 2 - 3);
    scene.add(backWall);

    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(roomWidth * 0.78 + 0.34, 4.75, 0.28),
      material(0x20232b)
    );
    frame.position.set(0, 4, screenZ - 0.16);
    scene.add(frame);

    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(roomWidth * 0.78, 4.42),
      new THREE.MeshBasicMaterial({ color: 0xd9e5ee, side: THREE.DoubleSide })
    );
    screen.position.set(0, 4, screenZ);
    scene.add(screen);

    const screenGlow = new THREE.PointLight(0x9bc7ff, 5.5, 18, 2);
    screenGlow.position.set(0, 4, screenZ + 1.1);
    scene.add(screenGlow);

    const ledMaterial = new THREE.MeshBasicMaterial({ color: 0xcaa34c });
    for (const side of [-1, 1]) {
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.045, 3.1, 0.045), ledMaterial);
      led.position.set(side * (roomWidth / 2 - 0.22), 1.85, 0.2);
      scene.add(led);
    }

    for (let row = 1; row <= rows; row++) {
      for (let seat = 1; seat <= cols; seat++) {
        const selected = row === Number(config.row) && seat === Number(config.seat);
        scene.add(createChair(seatX(seat), rowZ(row), selected));
      }
    }

    const currentRow = Number(config.row);
    const currentSeat = Number(config.seat);
    state.camera.position.set(seatX(currentSeat), 1.16, rowZ(currentRow) + 0.95);
    state.person = createPerson(seatX(currentSeat), rowZ(currentRow - 1));
    state.person.visible = state.personVisible;
    scene.add(createChair(seatX(currentSeat), rowZ(currentRow - 1)));
    scene.add(state.person);
    state.camera.near = 0.1;
    state.camera.far = 90;
    state.camera.updateProjectionMatrix();
    setYaw(0);
  }

  function initialise() {
    if (state.renderer) return true;
    try {
      state.scene = new THREE.Scene();
      state.camera = new THREE.PerspectiveCamera(57, 1, 0.1, 90);
      state.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
      state.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
      state.renderer.outputColorSpace = THREE.SRGBColorSpace;
      state.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      state.renderer.toneMappingExposure = 1.12;
      canvasHost.appendChild(state.renderer.domElement);
      state.renderer.domElement.setAttribute('aria-label', 'Трёхмерный вид кинозала с выбранного места');
      state.resizeObserver = new ResizeObserver(resize);
      state.resizeObserver.observe(canvasHost);
      return true;
    } catch (error) {
      console.error('Seat view initialisation failed:', error);
      canvasHost.innerHTML = '<div class="seat-view-fallback">Для 3D-просмотра включите аппаратное ускорение браузера или откройте страницу в современном браузере.</div>';
      return false;
    }
  }

  function openSeatView(config) {
    state.config = config;
    state.personVisible = false;

    const title = document.getElementById('seat-view-title');
    const details = document.getElementById('seat-view-details');
    const personButton = document.getElementById('seat-view-person');
    if (title) title.textContent = `РЯД ${config.row} · МЕСТО ${config.seat}`;
    if (details) {
      details.textContent = `${String(config.category || 'STANDARD').toUpperCase()} · ${Number(config.price || 0).toLocaleString('ru-RU')} ₽`;
    }
    if (personButton) {
      personButton.setAttribute('aria-pressed', 'false');
      personButton.innerHTML = '<i class="fas fa-user-plus"></i> Посадить зрителя впереди';
    }

    if (!initialise()) {
      modal.classList.add('is-open');
      modal.setAttribute('aria-hidden', 'false');
      return;
    }

    state.scene.clear();
    state.person = null;
    buildRoom(config);
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('seat-view-open');
    resize();
  }

  function closeSeatView() {
    modal.classList.remove('is-open');
    modal.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('seat-view-open');
    state.dragging = false;
    if (state.animationFrame) cancelAnimationFrame(state.animationFrame);
    state.animationFrame = 0;
  }

  document.getElementById('seat-view-close')?.addEventListener('click', closeSeatView);
  document.getElementById('seat-view-left')?.addEventListener('click', () => setYaw(state.yaw - THREE.MathUtils.degToRad(10)));
  document.getElementById('seat-view-right')?.addEventListener('click', () => setYaw(state.yaw + THREE.MathUtils.degToRad(10)));
  document.getElementById('seat-view-reset')?.addEventListener('click', () => setYaw(0));

  document.getElementById('seat-view-person')?.addEventListener('click', (event) => {
    state.personVisible = !state.personVisible;
    if (state.person) state.person.visible = state.personVisible;
    event.currentTarget.setAttribute('aria-pressed', String(state.personVisible));
    event.currentTarget.innerHTML = state.personVisible
      ? '<i class="fas fa-user"></i> Убрать зрителя впереди'
      : '<i class="fas fa-user-plus"></i> Посадить зрителя впереди';
    render();
  });

  canvasHost.addEventListener('pointerdown', (event) => {
    if (!state.renderer) return;
    state.dragging = true;
    state.pointerX = event.clientX;
    canvasHost.setPointerCapture(event.pointerId);
  });
  canvasHost.addEventListener('pointermove', (event) => {
    if (!state.dragging) return;
    const delta = event.clientX - state.pointerX;
    state.pointerX = event.clientX;
    setYaw(state.yaw - delta * 0.006);
  });
  const stopDragging = () => { state.dragging = false; };
  canvasHost.addEventListener('pointerup', stopDragging);
  canvasHost.addEventListener('pointercancel', stopDragging);
  canvasHost.addEventListener('lostpointercapture', stopDragging);

  // Delegate from the stable seat map. The original cinema.js click handler
  // still runs first and keeps booking/selection behaviour unchanged.
  const seatMap = document.getElementById('seat-map');
  seatMap?.addEventListener('click', (event) => {
    const seat = event.target.closest('.seat:not(.seat-empty):not(.seat-taken)');
    if (!seat || !seatMap.contains(seat)) return;

    const rowElement = seat.closest('.seat-row');
    if (!rowElement) return;
    const row = Number(rowElement.querySelector('.row-label')?.textContent?.trim());
    const rowCells = Array.from(rowElement.querySelectorAll('.seat'));
    const seatNumber = rowCells.indexOf(seat) + 1;
    const rows = seatMap.querySelectorAll('.seat-row').length;
    const cols = Math.max(1, ...Array.from(seatMap.querySelectorAll('.seat-row'))
      .map((item) => item.querySelectorAll('.seat').length));

    if (!row || seatNumber < 1) return;
    openSeatView({
      row,
      seat: seatNumber,
      category: seat.dataset.cat || 'standard',
      price: Number(seat.dataset.price) || 0,
      rows,
      cols
    });
  });

  modal.addEventListener('click', (event) => {
    if (event.target === modal) closeSeatView();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && modal.classList.contains('is-open')) closeSeatView();
  });

  window.openSeatView = openSeatView;
  window.closeSeatView = closeSeatView;
})();
