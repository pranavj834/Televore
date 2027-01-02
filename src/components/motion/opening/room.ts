// The picture of the opening: someone in an armchair switches the TV on, and the camera
// moves into the screen. (From the prototype: opening.js.)
//
// The page on the TV is the real one. It's given the place of the screen in the room,
// behind a hole in this picture. Only loaded when the opening is shown.
//
// Where everything in it comes from is in THIRD_PARTY_NOTICES.md.

import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { AS_PICTURE, CONTEXT, POSTERS } from "./early";

export type Room = { size: (bar: number) => void; frame: (seconds: number) => void; hang: () => void; dispose: () => void };

const TV = { w: 2.3, y: 1.52 };
const [ON, GO] = [2.0, 2.75]; // seconds: the TV goes on, and the camera starts moving
export const END = 5.4;

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const ease = (x: number) => {
  const c = clamp(x);
  return c * c * c * (c * (c * 6 - 15) + 10);
};
const part = (t: number, a: number, b: number) => ease((t - a) / (b - a));

// The posters come from elsewhere, so they may be late or missing. The film waits this many
// ms for them, once everything else is ready for its pictures, and then goes on without.
const POSTERS_MS = 300;

const MODELS = ["person", "chair", "cabinet", "plant", "table"] as const;

// `bar` is the width of the page's scroll bar, which is hidden meanwhile: the page keeps
// the width it has afterwards. Stops, with an error, once `ended` says so: from then on
// the page is in use, and must be left alone. `tell` hears how much of it is ready, from 0 to 1.
export async function buildRoom(canvas: HTMLCanvasElement, cover: HTMLElement, app: HTMLElement, bar: number, ended: AbortSignal, tell: (part: number) => void): Promise<Room> {
  // Where only the processor could draw this, it would be a slide show: this fails then.
  const renderer = new THREE.WebGLRenderer({ canvas, ...CONTEXT });
  const scene = new THREE.Scene();
  const listening = new AbortController();

  function dispose() {
    listening.abort();
    const textures = new Set<THREE.Texture>();
    scene.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose();
        for (const material of [object.material].flat() as THREE.Material[]) {
          for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value);
          material.dispose();
        }
        if (object instanceof THREE.SkinnedMesh) object.skeleton.dispose();
      }
      if (object instanceof THREE.Light) object.dispose();
    });
    textures.forEach((texture) => {
      texture.dispose();
      if (texture.image instanceof ImageBitmap) texture.image.close();
    });
    renderer.dispose();
    renderer.forceContextLoss(); // gives the graphics memory back now, not at some point
  }

  try {
    return await build();
  } catch (error) {
    dispose();
    throw error;
  }

  async function build(): Promise<Room> {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.debug.checkShaderErrors = false; // asking takes long
    const camera = new THREE.PerspectiveCamera(35, 1, 0.02, 60);
    scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x6a4a34, 1.05));

    const image = async (name: string) => {
      const texture = await new THREE.TextureLoader().loadAsync(`/opening/${name}.webp`);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 8;
      return texture;
    };
    // Compressed like a zip file: what comes out is the prototype's own file, bit by bit.
    const loader = new GLTFLoader();
    let [came, all] = [0, 0];
    const counted = async <T>(one: Promise<T>) => {
      all++;
      const it = await one;
      tell((FILES * ++came) / all);
      return it;
    };
    const model = async (name: string) => {
      const response = await fetch(`/opening/${name}.glbz`);
      if (!response.ok || !response.body) throw new Error(`No ${name}: ${response.status}`);
      const file = await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
      return (await loader.parseAsync(file, "")).scene;
    };
    // Decoded beside everything else, and never an error.
    const posters: Promise<ImageBitmap | null>[] = [];
    for (const [i, { url }] of POSTERS.entries()) posters.push(loadPoster(url, posters[i - 2]));
    async function loadPoster(url: string, before?: Promise<unknown>) {
      try {
        await before; // two at a time, see early.ts
        const response = await fetch(url, AS_PICTURE);
        if (!response.ok) return null;
        return await createImageBitmap(await response.blob(), { colorSpaceConversion: "none" });
      } catch {
        return null;
      }
    }
    const [models, wood] = await Promise.all([
      Promise.all(MODELS.map(async (name) => [name, await counted(model(name))] as const)),
      counted(image("floor")),
    ]);
    ended.throwIfAborted();
    const got = Object.fromEntries(models) as Record<(typeof MODELS)[number], THREE.Group>;

    const mat = (color: number, roughness = 0.85, more?: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ color, roughness, ...more });
    const put = (geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number, to: THREE.Object3D = scene) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(x, y, z);
      mesh.castShadow = mesh.receiveShadow = true;
      to.add(mesh);
      return mesh;
    };
    for (const name of MODELS) {
      got[name].traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        object.castShadow = name === "person" || name === "chair" || name === "table";
        object.receiveShadow = true;
        object.frustumCulled = false;
        if (object.castShadow) object.material.side = THREE.FrontSide;
        // The same numbers, but not as whole ones: Windows can't pass those on as they are,
        // and compiles every shader that bends the figure again when it's first used.
        const joints = object.geometry.getAttribute("skinIndex");
        if (joints) {
          const numbers = Float32Array.from({ length: joints.count * 4 }, (_, i) => joints.getComponent(i >> 2, i & 3));
          object.geometry.setAttribute("skinIndex", new THREE.BufferAttribute(numbers, 4));
        }
      });
    }

    // The room
    wood.wrapS = wood.wrapT = THREE.RepeatWrapping;
    wood.repeat.set(5, 5);
    wood.rotation = Math.PI / 2;
    put(new THREE.PlaneGeometry(12, 12), mat(0xb08a68, 0.55, { map: wood }), 0, 0, 4).rotation.x = -Math.PI / 2;
    const paint = mat(0x2f5d66, 0.95);
    put(new THREE.PlaneGeometry(12, 5), paint, 0, 2.5, -0.09);
    put(new THREE.PlaneGeometry(12, 5), paint, -3.7, 2.5, 5).rotation.y = Math.PI / 2;
    put(new THREE.PlaneGeometry(12, 5), paint, 3.7, 2.5, 5).rotation.y = -Math.PI / 2;
    put(new THREE.BoxGeometry(12, 0.12, 0.03), mat(0x26494f, 0.6), 0, 0.06, -0.075);
    put(new THREE.CylinderGeometry(1.75, 1.75, 0.018, 90), mat(0xc4562f, 1), 0.35, 0.009, 2.5);
    got.cabinet.position.set(0, 0, 0.2);
    got.plant.position.set(-1.9, 0, 0.55);
    got.plant.scale.setScalar(1.45);
    got.table.position.set(-0.75, 0, 2.15);
    got.table.rotation.y = 1.35;
    scene.add(got.cabinet, got.plant, got.table);
    put(new RoundedBoxGeometry(0.95, 0.075, 0.11, 4, 0.03), mat(0x15161a, 0.7), 0, 0.72, 0.25);
    // Until its picture is there, a poster is just its color. Their shaders are the same.
    const plain = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    plain.colorSpace = THREE.SRGBColorSpace;
    plain.needsUpdate = true;
    const hanging = new Set<() => void>(); // pictures that have come, but aren't on the wall
    const hang = () => {
      for (const it of hanging) it();
      hanging.clear();
    };
    ([[1.85, 1.85, 0.8], [2.55, 1.85, 0.8], [-1.95, 1.95, 0.72], [-2.65, 1.95, 0.72]] as const).forEach(([x, y, h], i) => {
      const w = h / 1.475;
      put(new THREE.BoxGeometry(w + 0.07, h + 0.07, 0.03), mat(0x16130f, 0.5), x, y, -0.07);
      const print = mat(POSTERS[i].color, 0.6, { map: plain });
      put(new THREE.PlaneGeometry(w, h), print, x, y, -0.053);
      void posters[i].then((picture) => {
        if (!picture) return;
        if (ended.aborted) return picture.close();
        hanging.add(() => {
          const texture = new THREE.Texture(picture);
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.anisotropy = 8;
          texture.flipY = false; // can't be done with these: it's turned over here
          const shown = Math.min(1, (picture.width * 1.475) / picture.height); // of its height
          const across = Math.min(1, picture.height / 1.475 / picture.width);
          texture.repeat.set(across, -shown);
          texture.offset.set((1 - across) / 2, (1 + shown) / 2);
          texture.needsUpdate = true;
          print.map = texture;
          print.color.set(0xffffff);
        });
      });
    });

    // A lamp
    const lamp = new THREE.Group();
    lamp.position.set(3.0, 0, 0.75);
    scene.add(lamp);
    const brass = mat(0x9a7440, 0.35, { metalness: 0.4 });
    put(new THREE.CylinderGeometry(0.15, 0.15, 0.025, 48), brass, 0, 0.012, 0, lamp);
    put(new THREE.CylinderGeometry(0.011, 0.011, 1.3, 16), brass, 0, 0.65, 0, lamp);
    const shade = mat(0xf0d3a0, 1, { emissive: 0xff9c46, emissiveIntensity: 0.9, side: THREE.DoubleSide });
    put(new THREE.CylinderGeometry(0.15, 0.22, 0.28, 48, 1, true), shade, 0, 1.36, 0, lamp).castShadow = false;
    const bulb = new THREE.PointLight(0xffa55a, 3.4, 7, 1.8);
    bulb.position.set(3.0, 1.36, 0.8);
    const moon = new THREE.DirectionalLight(0x9db9ff, 0.55);
    moon.position.set(-3, 5, 7);
    scene.add(bulb, moon);

    // The TV
    const frameOfTv = new THREE.Group();
    const glow = new THREE.PointLight(0xdfeaff, 0, 9, 1.6);
    const beam = new THREE.SpotLight(0xdfeaff, 0, 12, 1.15, 0.9, 1.3);
    scene.add(frameOfTv, glow, beam, beam.target);
    beam.castShadow = true;
    beam.shadow.mapSize.set(1024, 1024);
    beam.shadow.bias = -0.0006;
    beam.shadow.normalBias = 0.02;
    beam.shadow.radius = 6;
    const screen = new THREE.ShaderMaterial({
      transparent: true,
      blending: THREE.NoBlending,
      uniforms: { t: { value: 0 } },
      vertexShader: "varying vec2 v;void main(){v=uv-.5;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}",
      // t: 0 is off. Up to 0.35 a line of light opens, and up to 1 the light clears and the
      // page is there. (Alpha 0 lets it through.)
      fragmentShader: `varying vec2 v;uniform float t;void main(){float w=smoothstep(0.,.2,t)*.5,h=.004+smoothstep(.16,.42,t)*.5;float in_=t<=0.?0.:step(abs(v.x),w)*step(abs(v.y),h);
        float light=1.-smoothstep(.4,1.,t);vec3 off=vec3(.012,.014,.018)+.02*smoothstep(.1,.6,v.x+v.y);vec3 c=mix(off,vec3(.93,.97,1.),in_);float a=mix(1.,light,in_);gl_FragColor=vec4(c*a,a);}`,
    });
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), screen);
    scene.add(glass);

    // The person, sat down by turning each bone towards a direction
    const man = got.person;
    const bone = (name: string) => {
      const found = man.getObjectByName(name);
      if (!found) throw new Error(`The figure has no ${name}`);
      return found;
    };
    const seat = new THREE.Group();
    seat.position.set(0.85, 0, 2.75);
    seat.rotation.y = 0.16;
    scene.add(seat);
    got.chair.rotation.y = man.rotation.y = Math.PI;
    seat.add(got.chair, man);
    const q = new THREE.Quaternion();
    const p = new THREE.Quaternion();
    const aim = (name: string, child: string, direction: THREE.Vector3) => {
      man.updateWorldMatrix(true, true);
      const it = bone(name);
      const from = bone(child).getWorldPosition(V()).sub(it.getWorldPosition(V())).normalize();
      q.setFromUnitVectors(from, direction.clone().normalize().applyQuaternion(seat.quaternion));
      it.parent!.getWorldQuaternion(p);
      const world = it.getWorldQuaternion(new THREE.Quaternion()).premultiply(q);
      it.quaternion.copy(p.invert().multiply(world));
    };
    aim("Spine", "Spine1", V(0, 1, 0.3));
    aim("Spine1", "Spine2", V(0, 1, 0.24));
    aim("Spine2", "Neck", V(0, 1, 0.14));
    aim("Neck", "Head", V(0, 1, -0.12));
    aim("Head", "HeadTop_End", V(0, 1, 0.02));
    for (const [side, k] of [["Left", -1], ["Right", 1]] as const) {
      aim(`${side}UpLeg`, `${side}Leg`, V(0.17 * k, 0.02, -1));
      aim(`${side}Leg`, `${side}Foot`, V(0.03 * k, -1, k > 0 ? 0.12 : -0.28));
      aim(`${side}Foot`, `${side}ToeBase`, V(0.1 * k, -0.45, -1));
    }
    aim("LeftArm", "LeftForeArm", V(-0.5, -1, -0.12));
    aim("LeftForeArm", "LeftHand", V(0.05, -0.12, -1));
    aim("LeftHand", "LeftHandMiddle1", V(0.05, -0.2, -1));
    man.updateWorldMatrix(true, true);
    man.position.y += 0.55 - bone("Hips").getWorldPosition(V()).y;
    man.position.z += 0.17;
    for (const finger of ["Index", "Middle", "Ring", "Pinky"]) {
      for (const joint of [1, 2, 3]) {
        bone(`RightHand${finger}${joint}`).rotateX(0.62);
        bone(`LeftHand${finger}${joint}`).rotateX(0.2);
      }
    }
    const arm = ["RightArm", "RightForeArm", "RightHand"].map(bone);
    const pose = (upper: THREE.Vector3, lower: THREE.Vector3, itsHand: THREE.Vector3) => {
      aim("RightArm", "RightForeArm", upper);
      aim("RightForeArm", "RightHand", lower);
      aim("RightHand", "RightHandMiddle1", itsHand);
      return arm.map((each) => each.quaternion.clone());
    };
    const rest = pose(V(0.5, -1, -0.12), V(-0.05, -0.12, -1), V(0, -0.2, -1));
    const up = pose(V(0.32, -0.42, -1), V(-0.22, 0.42, -1), V(-0.2, 0.12, -1));
    const remote = new THREE.Group();
    remote.add(new THREE.Mesh(new RoundedBoxGeometry(0.042, 0.018, 0.17, 4, 0.007), mat(0x1a1b20, 0.45)));
    const led = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.004, 16), new THREE.MeshBasicMaterial({ color: 0xe23b2e }));
    led.position.set(0, 0.011, -0.06);
    remote.add(led);
    seat.add(remote);
    const [head, chest, thumb] = ["Head", "Spine1", "RightHandThumb2"].map(bone);
    const [head0, chest0, thumb0] = [head, chest, thumb].map((each) => each.quaternion.clone());

    let [full, W, H, k, mid, fade] = [1, 1, 1, 1, 1, 0.45];
    let fov = [36, 36];
    let [start, finish] = [V(), V()];
    const [look0, eye, look] = [V(), V(), V()];
    const M = new THREE.Matrix4(); // from pixels of the page to the wall
    const toWindow = new THREE.Matrix4(); // and from the camera to pixels of the window
    const mouse = { x: 0, y: 0, tx: 0, ty: 0 };

    function size(itsBar: number) {
      full = innerWidth;
      W = full - itsBar;
      H = innerHeight;
      app.style.width = `${W}px`;
      const tall = W / H < 1;
      renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
      renderer.setSize(full, H, false);
      camera.aspect = full / H;
      fov = tall ? [50, 108] : [36, 36];
      fade = tall ? 1 : 0.45;
      k = TV.w / W;
      const height = TV.w / Math.min(2.2, Math.max(1.5, W / H));
      mid = TV.y + height / 2 - (H * k) / 2; // the top of the page is at the top of the screen
      glass.scale.set(TV.w, height, 1);
      glass.position.set(0, TV.y, 0.001);
      frameOfTv.children.forEach((child) => child instanceof THREE.Mesh && child.geometry.dispose());
      frameOfTv.clear();
      const edge = 0.022;
      for (const s of [-1, 1]) {
        put(new THREE.BoxGeometry(TV.w + 2 * edge, edge, 0.07), black, 0, TV.y + (s * (height + edge)) / 2, -0.03, frameOfTv);
        put(new THREE.BoxGeometry(edge, height, 0.07), black, (s * (TV.w + edge)) / 2, TV.y, -0.03, frameOfTv);
      }
      glow.position.set(0, TV.y, 0.75);
      beam.position.set(0, TV.y, 0.1);
      beam.target.position.set(0.2, 0.9, 4);
      start = tall ? V(-0.7, 1.8, 7) : V(-1.25, 1.62, 5.35);
      look0.set(tall ? 0.05 : 0.72, tall ? 1.0 : 1.12, 1);
      seat.position.x = tall ? 0.5 : 0.85;
      got.table.position.x = tall ? -1.35 : -0.75;
      finish = V(((full - W) / 2) * k, mid, (H * k) / 2 / Math.tan((fov[1] * Math.PI) / 360));
      M.set(k, 0, 0, -TV.w / 2, 0, -k, 0, mid + (H * k) / 2, 0, 0, 1, 0, 0, 0, 0, 1);
    }
    const black = mat(0x0d0e11, 0.35, { metalness: 0.1 });

    const X = V(1, 0, 0);
    const [hand, knuckle, index, pinky] = [V(), V(), V(), V()];
    const at = (name: string, into: THREE.Vector3) => seat.worldToLocal(bone(name).getWorldPosition(into));
    const turn = (it: THREE.Object3D, from: THREE.Quaternion, angle: number) => it.quaternion.copy(from).multiply(q.setFromAxisAngle(X, angle));

    function frame(t: number) {
      mouse.x += (mouse.tx - mouse.x) * 0.06;
      mouse.y += (mouse.ty - mouse.y) * 0.06;
      const lift = part(t, 0.7, 1.55) * (1 - part(t, 2.5, 3.4));
      const press = part(t, 1.8, 1.95) * (1 - part(t, 2.05, 2.25));
      const on = clamp((t - ON) / 0.75);
      const go = part(t, GO, END);
      const power = on <= 0 ? 0 : (0.35 + 0.65 * on) * (on < 0.5 ? 0.8 + 0.2 * Math.sin(t * 70) : 1);

      arm.forEach((each, i) => each.quaternion.slerpQuaternions(rest[i], up[i], lift));
      turn(chest, chest0, Math.sin(t * 1.7) * 0.012 + lift * 0.05);
      turn(head, head0, 0.1 * (1 - part(t, 0.5, 1.3)) - Math.sin(t * 1.7) * 0.01);
      turn(thumb, thumb0, press * 0.35);
      seat.updateWorldMatrix(true, true);
      at("RightHand", hand);
      at("RightHandMiddle1", knuckle);
      at("RightHandIndex1", index);
      at("RightHandPinky1", pinky);
      const along = knuckle.clone().sub(hand).normalize();
      const across = index.clone().sub(pinky).normalize();
      const palm = along.clone().cross(across).normalize().multiplyScalar(-1); // away from the back of the hand
      remote.position.copy(knuckle).addScaledVector(palm, 0.034).addScaledVector(along, 0.035);
      remote.up.copy(palm);
      remote.lookAt(seat.localToWorld(remote.position.clone().sub(along)));

      screen.uniforms.t.value = on;
      glow.intensity = power * 4;
      beam.intensity = power * 16;

      eye.copy(start).add(V(mouse.x * 0.35 + t * 0.05, -mouse.y * 0.18, -t * 0.07).multiplyScalar(1 - go));
      camera.fov = fov[0] + (fov[1] - fov[0]) * go;
      camera.updateProjectionMatrix();
      camera.position.lerpVectors(eye, finish, go);
      camera.position.x -= Math.sin(go * Math.PI) * (fov[1] > 100 ? 0.4 : 0.12);
      look.lerpVectors(look0, V(finish.x, mid, 0), part(t, GO - 0.25, END - 0.5));
      camera.lookAt(look);
      camera.updateMatrixWorld();
      renderer.render(scene, camera);

      const m = toWindow
        .set(full / 2, 0, 0, full / 2, 0, -H / 2, 0, H / 2, 0, 0, 1, 0, 0, 0, 0, 1)
        .multiply(camera.projectionMatrix)
        .multiply(camera.matrixWorldInverse)
        .multiply(M).elements;
      m[2] = m[6] = m[14] = 0;
      m[10] = 1;
      app.style.transform = `matrix3d(${Array.from(m, (value) => +(value / m[15]).toFixed(9)).join(",")})`;
      cover.style.setProperty("--dark", String(1 - part(t, 0, 0.7)));
      canvas.style.opacity = String(1 - clamp((t - (END - fade)) / fade));
    }

    const { signal } = listening;
    addEventListener("pointermove", (event) => {
      mouse.tx = (event.clientX / innerWidth) * 2 - 1;
      mouse.ty = (event.clientY / innerHeight) * 2 - 1;
    }, { signal });

    size(bar);
    tell(BUILT);
    await prepare(renderer, scene, camera, ended, tell, async () => {
      await Promise.race([Promise.all(posters), new Promise((resolve) => setTimeout(resolve, POSTERS_MS))]);
      hang();
    });
    frame(0);
    await done(renderer);
    ended.throwIfAborted();
    return { size, frame, hang, dispose };
  }
}

// How much of the waiting is over when each part is done, on a usual computer.
const [FILES, BUILT, COMPILED, LINKED, PICTURES] = [0.2, 0.3, 0.55, 0.65, 0.85];
const AT_ONCE = 1_100_000; // pixels of textures handed over in one go
const FEW = 4;

// Gets the graphics card ready while the wordmark is shown. Everything on the screen is
// drawn by the same process as this, one job after the other, so a long one would stop the
// wordmark: this hands over many short ones, each after the one before it is done.
async function prepare(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, ended: AbortSignal, tell: (part: number) => void, pictures: () => Promise<void>) {
  const between = (from: number, to: number, done: number, all: number) => tell(from + ((to - from) * done) / Math.max(1, all));
  const meshes: THREE.Mesh[] = [];
  scene.traverse((object) => object instanceof THREE.Mesh && meshes.push(object));
  const materialOf = (mesh: THREE.Mesh) => mesh.material as THREE.MeshStandardMaterial;

  // Shaders are compiled beside everything else, if there's time before they're needed.
  // three.js doesn't do that for those of the shadows, so they get materials here: the
  // same as it would make for them, with the settings it's going to give them.
  const shadows = new THREE.Group();
  const shadowOf = new Map<THREE.Material, THREE.MeshDepthMaterial>();
  for (const mesh of meshes.filter((each) => each.castShadow)) {
    const { map, alphaMap, alphaTest, side } = materialOf(mesh);
    let shadow = shadowOf.get(materialOf(mesh));
    if (!shadow) {
      shadow = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaMap, alphaTest });
      shadow.side = side === THREE.FrontSide ? THREE.BackSide : side === THREE.BackSide ? THREE.FrontSide : THREE.DoubleSide;
      shadowOf.set(materialOf(mesh), shadow);
    }
    mesh.customDepthMaterial = shadow;
    const twin = mesh.clone(false);
    twin.material = shadow;
    shadows.add(twin);
  }
  const elsewhere = new THREE.WebGLRenderTarget(1, 1); // shadows aren't drawn on the canvas, which makes a difference
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const beside = gl.getExtension("KHR_parallel_shader_compile");
  const programs: WebGLProgram[] = [];
  // It also links each program while its shaders are still being compiled, and everything
  // on the screen waits for them then. So that's done here, once they are.
  gl.linkProgram = (program) => void programs.push(program);
  try {
    renderer.compile(scene, camera);
    renderer.setRenderTarget(elsewhere);
    renderer.compile(shadows, camera, scene);
    renderer.setRenderTarget(null);
  } finally {
    delete (gl as Partial<WebGL2RenderingContext>).linkProgram; // it's the usual one again
  }
  elsewhere.dispose();
  const until = async (isDone: () => boolean) => {
    while (!gl.isContextLost() && !isDone()) await new Promise((resolve) => setTimeout(resolve, 5));
    ended.throwIfAborted();
  };
  if (beside) {
    const shaders = programs.flatMap((program) => gl.getAttachedShaders(program) ?? []);
    await until(() => {
      const left = shaders.filter((shader) => !gl.getShaderParameter(shader, beside.COMPLETION_STATUS_KHR)).length;
      between(BUILT, COMPILED, shaders.length - left, shaders.length);
      return left === 0;
    });
    for (const program of programs) gl.linkProgram(program);
    await until(() => programs.every((program) => gl.getProgramParameter(program, beside.COMPLETION_STATUS_KHR)));
  } else {
    // Firefox does one after the other, for seconds.
    for (const [i, program] of programs.entries()) {
      gl.linkProgram(program);
      await done(renderer);
      ended.throwIfAborted();
      between(BUILT, PICTURES - 0.05, i + 1, programs.length); // most of the waiting there
    }
  }
  tell(LINKED);
  await pictures();
  ended.throwIfAborted();

  const textures = new Set<THREE.Texture>();
  for (const mesh of meshes) for (const value of Object.values(mesh.material)) if (value instanceof THREE.Texture) textures.add(value);
  let pixels = 0;
  let given = 0;
  for (const texture of textures) {
    between(LINKED, PICTURES, given++, textures.size);
    const { width = 0, height = 0 } = (texture.image ?? {}) as { width?: number; height?: number };
    if (pixels > 0 && pixels + width * height > AT_ONCE) {
      await done(renderer);
      ended.throwIfAborted();
      pixels = 0;
    }
    renderer.initTexture(texture);
    pixels += width * height;
  }
  await done(renderer);

  // A shader takes longest when it's first used: a few things at a time are drawn on their
  // own. (Nobody sees it: it's still dark.)
  const visible = meshes.filter((mesh) => mesh.visible);
  for (const mesh of visible) mesh.layers.disableAll();
  try {
    for (let i = 0; i < visible.length; i += FEW) {
      ended.throwIfAborted();
      const few = visible.slice(i, i + FEW);
      for (const mesh of few) mesh.layers.enable(0);
      renderer.render(scene, camera);
      for (const mesh of few) mesh.layers.disableAll();
      await done(renderer);
      between(PICTURES, 1, i + FEW, visible.length);
    }
  } finally {
    for (const mesh of visible) mesh.layers.enable(0);
  }
}

// When the graphics card has done everything it was given so far. Doesn't hold up anything.
async function done(renderer: THREE.WebGLRenderer) {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  if (!fence) return;
  gl.flush();
  while (gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED && !gl.isContextLost()) await new Promise((resolve) => setTimeout(resolve));
  gl.deleteSync(fence);
}
