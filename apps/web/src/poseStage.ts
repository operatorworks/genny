import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { PoseScene, CustomCamera } from "@genny/contracts";
import {
  buildMannequin,
  buildSolid,
  swatches,
  photoFov,
  near,
  far,
  landmarks,
  type V,
} from "@genny/pose3d";

export type Stage = ReturnType<typeof mountStage>;

export function mountStage(
  canvas: HTMLCanvasElement,
  shot: HTMLElement,
  inspect: HTMLElement,
  onMove: (c: CustomCamera) => void,
  unavailable: () => void,
) {
  const world = new THREE.Scene();
  const eye = new THREE.PerspectiveCamera(45, 1, near, far);
  eye.position.z = 2.5;
  const controls = new OrbitControls(eye, inspect);
  controls.minDistance = 0.08;
  controls.maxDistance = 90;
  function lost(e: Event) {
    e.preventDefault();
    unavailable();
  }
  canvas.addEventListener("webglcontextlost", lost);
  let renderer: THREE.WebGLRenderer | undefined;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
    });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.autoClear = false;
  } catch {
    unavailable();
  }
  const light = new THREE.DirectionalLight(0xfff3dd, 2);
  light.position.set(-2, 3, 4);
  world.add(new THREE.HemisphereLight(0xfefefe, 0x907a6a, 1.4), light);
  const material = new THREE.MeshStandardMaterial({
    // Write only the nearest surface's premultiplied color and alpha.
    // Blending each triangle would make overlapping limbs more opaque.
    transparent: true,
    premultipliedAlpha: true,
    blending: THREE.NoBlending,
    color: 0xd4cec3,
    roughness: 0.8,
  });
  const model = new THREE.Mesh(new THREE.BufferGeometry(), material);
  const paint = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.8,
  });
  const solids = new THREE.Mesh(new THREE.BufferGeometry(), paint);
  world.add(model, solids);
  const camera = new THREE.PerspectiveCamera(45, 1, near, far);
  let source: PoseScene | undefined,
    showInspect = true,
    navigating = true;
  const size = new THREE.Vector2();
  function render() {
    if (!renderer || !source) return;
    const bounds = canvas.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    if (size.x !== bounds.width || size.y !== bounds.height) {
      size.set(bounds.width, bounds.height);
      renderer.setSize(bounds.width, bounds.height, false);
    }
    renderer.setScissorTest(false);
    renderer.clear();
    renderer.setScissorTest(true);
    function draw(element: HTMLElement, lens: THREE.PerspectiveCamera) {
      const r = element.getBoundingClientRect();
      const view = new THREE.Vector4(
        r.left - bounds.left,
        bounds.bottom - r.bottom,
        r.width,
        r.height,
      );
      renderer!.setViewport(view);
      renderer!.setScissor(view);
      renderer!.render(world, lens);
    }
    draw(shot, camera);
    if (showInspect) draw(inspect, eye);
  }
  function changed() {
    onMove({
      mode: "custom",
      position: eye.position.toArray(),
      orientation: eye.quaternion.toArray(),
      fov: eye.fov,
    });
    render();
  }
  controls.addEventListener("change", changed);
  const resize = new ResizeObserver(render);
  for (const element of [canvas, shot, inspect]) resize.observe(element);
  function center(target: THREE.Vector3, distance: number, reset = false) {
    const direction = reset
      ? new THREE.Vector3(0, 0, 1)
      : eye.position.clone().sub(controls.target).normalize();
    controls.target.copy(target);
    eye.position.copy(target).addScaledVector(direction, distance);
    controls.update();
  }
  function fit(reset = false) {
    const points =
      source?.figures.flatMap((f) =>
        landmarks(f.rig).map((p) => new THREE.Vector3(...p)),
      ) ?? [];
    const vertices = solids.geometry.getAttribute("position");
    for (let i = 0; i < (vertices?.count ?? 0); i++)
      points.push(new THREE.Vector3().fromBufferAttribute(vertices, i));
    if (!points.length) {
      center(new THREE.Vector3(0, 0, -2.4), 2.5, true);
      return;
    }
    const sphere = new THREE.Box3()
      .setFromPoints(points)
      .getBoundingSphere(new THREE.Sphere());
    center(sphere.center, sphere.radius * 3.1, reset);
  }
  function update(
    scene: PoseScene,
    crop: boolean,
    visible: boolean,
    opacity: number,
  ) {
    model.visible = visible && opacity > 0;

    material.opacity = opacity;
    if (scene.objects !== source?.objects) {
      const geometry = new THREE.BufferGeometry(),
        positions: number[] = [],
        normals: number[] = [],
        colors: number[] = [],
        indices: number[] = [];
      scene.objects?.forEach((o, i) => {
        const color = new THREE.Color(swatches[i][1]);
        for (const part of o.parts) {
          const mesh = buildSolid(part),
            offset = positions.length / 3;
          for (const v of mesh.vertices) {
            positions.push(...v.position);
            normals.push(...v.normal);
            colors.push(...color.toArray());
          }
          for (const face of mesh.triangles)
            for (const k of face) indices.push(offset + k);
        }
      });
      geometry.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(positions, 3),
      );
      geometry.setAttribute(
        "normal",
        new THREE.Float32BufferAttribute(normals, 3),
      );
      geometry.setAttribute(
        "color",
        new THREE.Float32BufferAttribute(colors, 3),
      );
      geometry.setIndex(indices);
      solids.geometry.dispose();
      solids.geometry = geometry;
    }
    const { width, height, camera: c, photoCrop } = scene;
    const refit =
      !source ||
      scene.figures.map((f) => f.id).join() !==
        source.figures.map((f) => f.id).join();
    if (scene.figures !== source?.figures) {
      const geometry = new THREE.BufferGeometry(),
        positions: number[] = [],
        normals: number[] = [],
        indices: number[] = [];
      for (const figure of scene.figures) {
        const mesh = buildMannequin(figure),
          offset = positions.length / 3;
        for (const v of mesh.vertices) {
          positions.push(...v.position);
          normals.push(...v.normal);
        }
        for (const t of mesh.triangles)
          for (const i of t.indices) indices.push(i + offset);
      }
      geometry.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(positions, 3),
      );
      geometry.setAttribute(
        "normal",
        new THREE.Float32BufferAttribute(normals, 3),
      );
      geometry.setIndex(indices);
      model.geometry.dispose();
      model.geometry = geometry;
    }
    source = scene;
    showInspect = !crop;
    controls.enabled = showInspect && navigating;
    if (c.mode === "photo" && photoCrop) {
      camera.position.set(0, 0, 0);
      camera.quaternion.identity();
      camera.fov = photoFov;
      camera.setViewOffset(
        width,
        height,
        photoCrop.left,
        photoCrop.top,
        photoCrop.size,
        photoCrop.size,
      );
    } else if (c.mode === "custom") {
      camera.position.fromArray(c.position);
      camera.quaternion.fromArray(c.orientation);
      camera.fov = c.fov;
      camera.aspect = 1;
      camera.clearViewOffset();
    }
    camera.updateProjectionMatrix();
    if (refit) fit();
    render();
  }
  function navigate(azimuth = 0, elevation = 0, scale = 1, dx = 0, dy = 0) {
    const orbit = new THREE.Spherical().setFromVector3(
      eye.position.clone().sub(controls.target),
    );
    orbit.theta += azimuth;
    orbit.phi += elevation;
    orbit.makeSafe();
    controls.target.add(
      new THREE.Vector3(dx, dy, 0)
        .applyQuaternion(eye.quaternion)
        .multiplyScalar(orbit.radius),
    );
    orbit.radius *= scale;
    eye.position.setFromSpherical(orbit).add(controls.target);
    controls.update();
  }
  return {
    update,
    navigate,
    fit,
    focus: (p: V, scale: number) =>
      center(new THREE.Vector3(...p), 0.75 * scale),
    enable: (enabled: boolean) => {
      navigating = enabled;
      controls.enabled = enabled && showInspect;
    },
    dispose() {
      resize.disconnect();
      controls.removeEventListener("change", changed);
      controls.dispose();
      canvas.removeEventListener("webglcontextlost", lost);
      model.geometry.dispose();
      solids.geometry.dispose();
      paint.dispose();
      material.dispose();
      renderer?.dispose();
      renderer?.forceContextLoss();
    },
  };
}
