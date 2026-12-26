import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  BODY_PARTS,
  FIGURE_HEAD_RADIUS,
  FIGURE_SEGMENTS,
  JOINT_PARTS,
  figureCamera,
  type BodyPose,
  type RepJoint,
} from '@workspace/shared';

interface Props {
  pose: BodyPose;
  joint: RepJoint;
  label: string;
  unavailable: string;
}

const UP = new THREE.Vector3(0, 1, 0);

function createScene(canvas: HTMLCanvasElement) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
  });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    35,
    canvas.clientWidth / canvas.clientHeight,
    0.1,
    20
  );
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445066, 1.6));
  const light = new THREE.DirectionalLight(0xffffff, 1.4);
  light.position.set(-2, 3, 2);
  scene.add(light);
  const material = (color: number) =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.65 });
  const materials = {
    body: material(0xb8bfcc),
    highlight: material(0x2b70f5),
    unclear: material(0x777777),
  };
  const geometries: THREE.BufferGeometry[] = [];
  const mesh = (geometry: THREE.BufferGeometry) => {
    geometries.push(geometry);
    const made = new THREE.Mesh(geometry, materials.body);
    scene.add(made);
    return made;
  };
  const limbs = FIGURE_SEGMENTS.map((segment) => ({
    segment,
    tube: mesh(
      new THREE.CylinderGeometry(
        segment.toRadius,
        segment.fromRadius,
        1,
        24,
        1,
        true
      )
    ),
  }));
  const balls = BODY_PARTS.map((part) => {
    const radius =
      part === 'head'
        ? FIGURE_HEAD_RADIUS
        : Math.max(
            ...FIGURE_SEGMENTS.flatMap((s) =>
              s.from === part
                ? [s.fromRadius]
                : s.to === part
                  ? [s.toRadius]
                  : []
            )
          );
    return { part, ball: mesh(new THREE.SphereGeometry(radius, 24, 18)) };
  });
  const start = new THREE.Vector3();
  const end = new THREE.Vector3();
  const direction = new THREE.Vector3();

  return {
    resize() {
      const { clientWidth, clientHeight } = canvas;
      if (!clientWidth || !clientHeight) return;
      renderer.setSize(clientWidth, clientHeight, false);
      camera.aspect = clientWidth / clientHeight;
      camera.updateProjectionMatrix();
    },
    draw(pose: BodyPose, joint: RepJoint, yaw: number) {
      for (const { segment, tube } of limbs) {
        start.fromArray(pose.points[segment.from]);
        end.fromArray(pose.points[segment.to]);
        direction.subVectors(end, start);
        tube.position.addVectors(start, end).multiplyScalar(0.5);
        tube.scale.set(1, Math.max(direction.length(), 0.001), 1);
        tube.quaternion.setFromUnitVectors(UP, direction.normalize());
        tube.material = pose.unclear.includes(segment.to)
          ? materials.unclear
          : materials.body;
      }
      for (const { part, ball } of balls) {
        ball.position.fromArray(pose.points[part]);
        ball.material = pose.unclear.includes(part)
          ? materials.unclear
          : JOINT_PARTS[joint].includes(part)
            ? materials.highlight
            : materials.body;
      }
      const view = figureCamera(yaw);
      camera.position.fromArray(view.position);
      camera.lookAt(...view.target);
      renderer.render(scene, camera);
    },
    dispose() {
      geometries.forEach((geometry) => geometry.dispose());
      Object.values(materials).forEach((m) => m.dispose());
      renderer.dispose();
    },
  };
}

/** The person as a 3D figure; drag, or use the arrow keys, to turn it. */
export default function BodyFigure({ pose, joint, label, unavailable }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<ReturnType<typeof createScene> | null>(null);
  const drag = useRef<{ x: number; yaw: number } | null>(null);
  const [yaw, setYaw] = useState(0);
  // three.js needs WebGL 2; without it the video and the marks still work.
  const [failed] = useState(
    () => !document.createElement('canvas').getContext('webgl2')
  );

  useEffect(() => {
    if (!canvas.current) return;
    scene.current = createScene(canvas.current);
    return () => {
      scene.current?.dispose();
      scene.current = null;
    };
  }, []);

  useEffect(() => {
    scene.current?.draw(pose, joint, yaw);
    const element = canvas.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      scene.current?.resize();
      scene.current?.draw(pose, joint, yaw);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [pose, joint, yaw]);

  if (failed) {
    return (
      <p className="flex h-full items-center justify-center p-4 text-sm text-muted-foreground">
        {unavailable}
      </p>
    );
  }
  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label={label}
      tabIndex={0}
      className="h-full w-full cursor-grab touch-none"
      onPointerDown={(e) => {
        drag.current = { x: e.clientX, yaw };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (drag.current) {
          setYaw(drag.current.yaw - (e.clientX - drag.current.x) * 0.012);
        }
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') setYaw((y) => y - 0.2);
        if (e.key === 'ArrowRight') setYaw((y) => y + 0.2);
      }}
    />
  );
}
