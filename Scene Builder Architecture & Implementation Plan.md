# Technical Design & Implementation Plan: Cinematic Scene Builder

## System Overview

The Scene Builder is a web-based, real-time 3D pre-visualization application tailored for filmmakers, directors, and cinematographers built on **Three.js** and **React Three Fiber (R3F)**. It bridges 3D layout tools with physical filmmaking concepts (lens math, PBR material evaluation, physical lighting setups, actor blocking, shot list generation, and sequence management).

---

## 1\. Tech Stack & Architectural Framework

### 1.1 Core Stack

* **Graphics Engine:** Three.js (WebGL2 / WebGPU) managed via `@react-three/fiber` (R3F).  
* **State Management:** Zustand (for high-performance scene graph updates and camera synchronization without re-render lag).  
* **UI & Inspector:** Tailwind CSS \+ Shadcn UI \+ `@react-three/drei` (TransformControls, Gizmos, CameraHelpers).  
* **Physics & Collisions:** `@react-three/rapier` (WebAssembly) for object snapping, surface alignment, and floor raycasting.  
* **Post-Processing Pipeline:** `@react-three/postprocessing` (`pmndrs/postprocessing`) for Bokeh DoF, ACESFilmic tone mapping, SSAO, and exposure metering passes.  
* **File Formats & Interop:** `.gltf` / `.glb` (3D Models), `.hdr` / `.exr` (Environment Maps), `.usdz` / `.usd` (Universal Scene Description export), `.json` (Scene manifests).

### 1.2 Core System Architecture

```
┌────────────────────────────────────────────────────────────────────────┐
│                        User Interface Layer (React)                    │
│   [Viewport UI]  [Hierarchy Tree]  [Inspector Panel]  [Timeline/NLE]   │
└───────────────────┬────────────────────────────────┬───────────────────┘
                    │                                │
┌───────────────────▼────────────────────────────────▼───────────────────┐
│                    Application State Store (Zustand)                   │
│      [Scene Graph]  [Active CineCamera]  [Light Rig]  [Undo/Redo Stack]  │
└───────────────────┬────────────────────────────────┬───────────────────┘
                    │                                │
┌───────────────────▼────────────────────────────────▼───────────────────┐
│                  Engine Core (Three.js / WebGL2 / WebGPU)              │
│  [Physical CineCamera]  [PBR Shader Engine]    [Physically Correct Light]│
│  [Transform Gizmos]     [Shadow Map Engine]    [Exposure / False Color] │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 2\. Technical Specifications & Math Engine

### 2.1 Physical Camera & Lens Math Module

Standard `PerspectiveCamera` instances are wrapped in a `CineCamera` system.

* **Sensor Dimensions:**

  * Full Frame ($36\,\text{mm} \times 24\,\text{mm}$)
  * Super 35 ($24.89\,\text{mm} \times 18.66\,\text{mm}$)
  * Micro Four Thirds ($17.3\,\text{mm} \times 13\,\text{mm}$)  
* **Field of View (FOV) Formula:**

  $$
  \text{FOV}_h = 2 \cdot \arctan\left(\frac{\text{Sensor Width}}{2 \cdot f}\right)
  $$

  *(where $f$ is the focal length in millimeters)*

* **Depth of Field (DoF):**

  * Calculate Hyperfocal Distance ($H$):

    $$H=\frac{{f}^{2}}{N\cdot c}+f$$

    *(where $N$ is $f$\-number, $c$ is circle of confusion set to $0.029\,\text{mm}$ for Full Frame)*

  * Driven real-time via `BokehPass` with adjustable aperture, focus distance, and blade aperture ring presets.

### 2.2 Material & Surface Lighting Evaluation Pipeline

To accurately reflect how light hits objects in a scene, all models must adhere to a standardized PBR workflow.

* **PBR Channel Requirements:**

  * **BaseColor / Albedo (`map`):** Flat diffuse map stripped of pre-baked shadows or ambient occlusion.  
  * **Roughness (`roughnessMap`):** Microsurface scatter evaluation ($0.0 = \text{mirror reflection}$, $1.0 = \text{matte finish}$).  
  * **Metalness (`metalnessMap`):** Conductor vs. Dielectric reflection math.  
  * **Normal (`normalMap`):** Surface normal perturbations for surface details.  
* **Material Inspection Overrides:**

  * **Clay Render Mode:** Global material override setting scene meshes to neutral gray (`roughness: 0.5`, `metalness: 0.0`) for evaluating key/fill/rim light balances without texture distraction.  
  * **Chrome & Matte Reference Spheres:** Instantiated target spheres in front of the active camera for measuring key direction and reflections.

### 2.3 Physically Correct Lighting & Shadow Engine

Three.js lighting must operate in physically correct mode (`renderer.useLegacyLights = false`).

* **Light Types & Specifications:**

  * **Directional (Sun/Moon):** Parallel rays. Driven by intensity in Lux, color temperature (Kelvin), Azimuth, and Elevation angles.  
  * **SpotLight (Studio Key/Fill):** Physical falloff (`decay = 2.0`), intensity in Lumens, `angle` (cone spread), and `penumbra` (edge falloff factor). Includes barn-door clipping planes.  
  * **RectAreaLight (Softboxes/Windows):** Planar rectangular emitters. Evaluated via LTC (Linearly Transformed Cosines) for realistic soft specular reflections on characters.  
  * **HDRI Ambient Environment:** Filtered via `PMREMGenerator` for global illumination and reflections without runtime performance overhead.  
* **Color Temperature System:**

  * Convert Kelvin values (2000K to 10000K) to RGB color vectors using Planckian locus approximations (e.g., 3200K Tungsten Warm vs. 5600K Daylight).  
* **Shadow Optimization Architecture:**

  * Renderer configured with `THREE.PCFSoftShadowMap`.  
  * Automatic shadow camera frustum fitting (`near`, `far`, `top`, `bottom`) based on scene bounding box calculations.  
  * Bias adjustment algorithm ($\text{bias} = -0.0005$) to prevent shadow acne and light leaking.

### 2.4 Diagnostic Exposure & Monitoring Tools

* **False Color Shader Pass:**

  * Custom post-processing shader mapping pixel luminance values to cinematic exposure false colors:  
    * **Purple / Blue:** Underexposed (Shadows / Black Clipping).  
    * **Green:** 18% Neutral Gray (Middle Gray reference).  
    * **Pink:** Caucasian Skin Tone target (\~70% IRE).  
    * **Red / Yellow:** Overexposed (Highlight Clipping).  
* **Viewport Helpers:**

  * `SpotLightHelper`, `DirectionalLightHelper`, `CameraHelper`, and focal plane visualizers toggled per viewport mode.

---

## 3\. Scene File Schema & Serialization System

To ensure scenes can be saved, restored, or exported, the application defines a rigid TypeScript schema.

```ts
export interface Vector3D {
  x: number;
  y: number;
  z: number;
}

export interface Euler3D {
  x: number;
  y: number;
  z: number;
}

export interface CameraNode {
  id: string;
  name: string;
  sensorWidth: number; // mm
  sensorHeight: number; // mm
  focalLength: number; // mm
  aperture: number; // f-stop
  focusDistance: number; // meters
  position: Vector3D;
  rotation: Euler3D;
}

export interface LightNode {
  id: string;
  name: string;
  type: 'directional' | 'spot' | 'rectarea' | 'point';
  colorKelvin: number;
  intensity: number; // Lumens or Lux
  distance: number;
  decay: number;
  angle?: number;
  penumbra?: number;
  castShadow: boolean;
  shadowMapSize: number;
  position: Vector3D;
  rotation: Euler3D;
  target?: Vector3D;
}

export interface ModelNode {
  id: string;
  name: string;
  assetUrl: string;
  position: Vector3D;
  rotation: Euler3D;
  scale: Vector3D;
  clayOverride: boolean;
  castShadow: boolean;
  receiveShadow: boolean;
}

export interface SceneData {
  version: string;
  metadata: {
    title: string;
    author: string;
    created: number;
    modified: number;
  };
  environment: {
    hdriUrl?: string;
    backgroundIntensity: number;
    environmentIntensity: number;
  };
  activeCameraId: string;
  cameras: CameraNode[];
  lights: LightNode[];
  models: ModelNode[];
}
```

---

## 4\. Transactional State Management & Undo/Redo

The scene builder uses the **Command Pattern** for transactional updates to ensure infinite undo/redo capability across transforms, camera adjustments, and lighting tweaks.

```ts
export interface ICommand {
  execute(): void;
  undo(): void;
}

export class TransformCommand implements ICommand {
  constructor(
    private nodeId: string,
    private oldTransform: { position: Vector3D; rotation: Euler3D; scale: Vector3D },
    private newTransform: { position: Vector3D; rotation: Euler3D; scale: Vector3D },
    private updateFn: (id: string, t: { position: Vector3D; rotation: Euler3D; scale: Vector3D }) => void
  ) {}

  execute(): void {
    this.updateFn(this.nodeId, this.newTransform);
  }

  undo(): void {
    this.updateFn(this.nodeId, this.oldTransform);
  }
}

export class UndoRedoManager {
  private undoStack: ICommand[] = [];
  private redoStack: ICommand[] = [];

  execute(command: ICommand): void {
    command.execute();
    this.undoStack.push(command);
    this.redoStack = []; // Clear redo stack on new action
  }

  undo(): void {
    const command = this.undoStack.pop();
    if (command) {
      command.undo();
      this.redoStack.push(command);
    }
  }

  redo(): void {
    const command = this.redoStack.pop();
    if (command) {
      command.execute();
      this.undoStack.push(command);
    }
  }
}
```

---

## 5\. High-Resolution Offline Render Pipeline

During real-time editing, the viewport runs with optimized settings. When rendering a snapshot or storyboard frame, the engine switches to high-quality offline rendering.

```ts
export async function captureHighResFrame(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  width: number = 3840,
  height: number = 2160
): Promise<string> {
  // 1. Preserve active settings
  const originalSize = new THREE.Vector2();
  renderer.getSize(originalSize);
  const originalPixelRatio = renderer.getPixelRatio();

  // 2. Instantiate high-res offscreen render target
  const renderTarget = new THREE.WebGLRenderTarget(width, height, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    encoding: THREE.sRGBEncoding,
  });

  // 3. Temporary quality boost
  renderer.shadowMap.needsUpdate = true;
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);

  // 4. Render frame to target
  renderer.setRenderTarget(renderTarget);
  renderer.clear();
  renderer.render(scene, camera);

  // 5. Extract frame pixels
  const pixels = new Uint8Array(width * height * 4);
  renderer.readRenderTargetPixels(renderTarget, 0, 0, width, height, pixels);

  // 6. Restore viewport context
  renderer.setRenderTarget(null);
  renderer.setSize(originalSize.x, originalSize.y, false);
  renderer.setPixelRatio(originalPixelRatio);
  renderTarget.dispose();

  // 7. Convert frame to Data URL (PNG)
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const imageData = ctx.createImageData(width, height);
  imageData.data.set(pixels);
  ctx.putImageData(imageData, 0, 0);

  return canvas.toDataURL('image/png');
}
```

---

## 6\. VRAM & Memory Lifecycle Architecture

To prevent browser WebGL memory leaks when adding, updating, or deleting 3D models and lights:

```ts
export function disposeSceneHierarchy(node: THREE.Object3D): void {
  if (!node) return;

  node.traverse((child) => {
    // 1. Dispose Geometry
    if ((child as THREE.Mesh).geometry) {
      (child as THREE.Mesh).geometry.dispose();
    }

    // 2. Dispose Materials & Textures
    if ((child as THREE.Mesh).material) {
      const materials = Array.isArray((child as THREE.Mesh).material)
        ? ((child as THREE.Mesh).material as THREE.Material[])
        : [(child as THREE.Mesh).material as THREE.Material];

      materials.forEach((mat) => {
        Object.keys(mat).forEach((key) => {
          const prop = (mat as unknown as Record<string, unknown>)[key];
          if (prop && typeof prop === 'object' && 'dispose' in prop && typeof prop.dispose === 'function') {
            prop.dispose();
          }
        });
        mat.dispose();
      });
    }
  });

  // 3. Remove node from parent scene graph
  if (node.parent) {
    node.parent.remove(node);
  }
}
```

---

## 7\. Step-by-Step Implementation Roadmap for Agents

### Phase 1: Engine Core, Viewport & Asset Pipeline

- [ ] Initialize Canvas with ACESFilmicToneMapping (`toneMappingExposure: 1.0`) and sRGB output encoding.  
- [ ] Render 1:1 metric grid floor with snapping and object alignment raycasting.  
- [ ] Integrate `GLTFLoader` with DRACO compression parsing.  
- [ ] Wire `@react-three/drei` `TransformControls` with `UndoRedoManager` integration.

### Phase 2: Material & Lighting System Integration

- [ ] Implement `SpotLight` wrapper supporting Lumens, Kelvin color conversion, `angle`, `penumbra`, and `decay: 2`.  
- [ ] Implement `RectAreaLight` for studio softbox setups.  
- [ ] Enable `PCFSoftShadowMap` with dynamic shadow frustum auto-fitting.  
- [ ] Build global `Clay Render` override state and toggleable chrome/matte reference spheres.

### Phase 3: Physical Camera & Cinematic Monitoring

- [ ] Build `CineCamera` class extending `PerspectiveCamera` with sensor size, focal length, aperture, and focus distance controls.  
- [ ] Integrate `EffectComposer` with configurable `BokehPass` for Depth of Field.  
- [ ] Implement custom **False Color shader pass** evaluating pixel luminance against IRE color scales.  
- [ ] Render aspect ratio frame guides (16:9, 2.39:1 Anamorphic, 4:3) with Action/Title safe lines.

### Phase 4: Actor Blocking & Posing System

- [ ] Load standard humanoid GLTF proxy actors.  
- [ ] Set up CCDIK (Inverse Kinematics) targets for limbs and head look-at targets.  
- [ ] Implement pose loader/saver storing transform matrices for main bones.

### Phase 5: Sequencer, High-Res Export & Serialization

- [ ] Implement multi-viewport split layout (Active CineCamera render output vs. Top-Down schematic view).  
- [ ] Implement JSON scene serialization (`SceneData`) with save/load hooks.  
- [ ] Wire `captureHighResFrame` for exporting 4K PNG snapshot frames and multi-shot PDF storyboards.

---

## 8\. Verification & Testing Criteria

1. **Lens Precision Test:** A 50mm focal length on a 36x24mm Full Frame sensor must yield an exact horizontal FOV of $39.{6}^{\circ }$.  
2. **PBR Lighting Accuracy:** Light intensity falloff must obey the inverse-square law ($\text{Intensity} \propto 1/d^2$) when `decay = 2`.  
3. **Viewport Performance Benchmark:** The viewport must sustain 60 FPS on integrated GPUs with 30 active props, 3 shadow-casting spotlights ($2048\times 2048$ shadow maps), and 2 rigged proxy actors.  
4. **Memory Leak Check:** Adding and disposing 50 GLTF models in sequence must return VRAM memory usage to baseline without leaks.  
5. **Data Integrity:** Scene state serialization (`.scene.json`) must accurately restore material overrides, camera spline paths, keyframes, light colors, and shadow settings.