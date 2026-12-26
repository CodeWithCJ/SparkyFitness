import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { GLView, type ExpoWebGLRenderingContext } from 'expo-gl';
import Svg, { Circle, Line } from 'react-native-svg';
import * as THREE from 'three';
import {
  BODY_PARTS,
  FIGURE_HEAD_RADIUS,
  FIGURE_SEGMENTS,
  JOINT_PARTS,
  figureCamera,
  type BodyPart,
  type BodyPose,
  type RepJoint,
} from '@workspace/shared';

interface Props {
  pose: BodyPose;
  joint: RepJoint;
  width: number;
  height: number;
  label: string;
}

const BODY = 0xb8bfcc;
const HIGHLIGHT = 0x2b70f5;
const UNCLEAR = 0x777777;
const UP = new THREE.Vector3(0, 1, 0);

interface Scene {
  draw: (pose: BodyPose, joint: RepJoint, yaw: number) => void;
  dispose: () => void;
}

function createScene(gl: ExpoWebGLRenderingContext): Scene {
  const width = gl.drawingBufferWidth;
  const height = gl.drawingBufferHeight;
  // three.js only needs a few canvas members; expo-gl supplies the context.
  const canvas = {
    width,
    height,
    clientHeight: height,
    style: {},
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  } as unknown as HTMLCanvasElement;
  const renderer = new THREE.WebGLRenderer({
    canvas,
    context: gl as unknown as WebGL2RenderingContext,
    antialias: true,
    alpha: true,
  });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 20);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445066, 1.6));
  const light = new THREE.DirectionalLight(0xffffff, 1.4);
  light.position.set(-2, 3, 2);
  scene.add(light);

  const material = (color: number) =>
    new THREE.MeshStandardMaterial({ color, roughness: 0.65 });
  const materials = {
    body: material(BODY),
    highlight: material(HIGHLIGHT),
    unclear: material(UNCLEAR),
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
        18,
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
    return { part, ball: mesh(new THREE.SphereGeometry(radius, 18, 14)) };
  });

  const start = new THREE.Vector3();
  const end = new THREE.Vector3();
  const direction = new THREE.Vector3();

  return {
    draw(pose, joint, yaw) {
      const materialFor = (part: BodyPart) =>
        pose.unclear.includes(part)
          ? materials.unclear
          : JOINT_PARTS[joint].includes(part)
            ? materials.highlight
            : materials.body;
      for (const { segment, tube } of limbs) {
        start.fromArray(pose.points[segment.from]);
        end.fromArray(pose.points[segment.to]);
        direction.subVectors(end, start);
        const length = direction.length();
        tube.position.addVectors(start, end).multiplyScalar(0.5);
        tube.scale.set(1, Math.max(length, 0.001), 1);
        tube.quaternion.setFromUnitVectors(UP, direction.normalize());
        tube.material = pose.unclear.includes(segment.to)
          ? materials.unclear
          : materials.body;
      }
      for (const { part, ball } of balls) {
        ball.position.fromArray(pose.points[part]);
        ball.material = materialFor(part);
      }
      const view = figureCamera(yaw);
      camera.position.fromArray(view.position);
      camera.lookAt(...view.target);
      renderer.render(scene, camera);
      gl.endFrameEXP();
    },
    dispose() {
      geometries.forEach((geometry) => geometry.dispose());
      Object.values(materials).forEach((m) => m.dispose());
      renderer.dispose();
    },
  };
}

/** A flat figure, used when 3D cannot start on this phone. */
function FlatFigure({
  pose,
  joint,
  width,
  height,
  yaw,
}: Props & { yaw: number }) {
  const at = (part: BodyPart) => {
    const [x, y, z] = pose.points[part];
    const across = x * Math.cos(yaw) - z * Math.sin(yaw);
    const scale = height / 2;
    return { x: width / 2 + across * scale, y: height * 0.94 - y * scale };
  };
  return (
    <Svg width={width} height={height}>
      {FIGURE_SEGMENTS.map(({ from, to, fromRadius }) => (
        <Line
          key={`${from}-${to}`}
          x1={at(from).x}
          y1={at(from).y}
          x2={at(to).x}
          y2={at(to).y}
          stroke={pose.unclear.includes(to) ? '#777777' : '#8b93a5'}
          strokeWidth={fromRadius * height * 0.8}
          strokeLinecap="round"
        />
      ))}
      <Circle
        cx={at('head').x}
        cy={at('head').y}
        r={height / 20}
        fill="#8b93a5"
      />
      {JOINT_PARTS[joint].map((part) => (
        <Circle
          key={part}
          cx={at(part).x}
          cy={at(part).y}
          r={7}
          fill={pose.unclear.includes(part) ? '#777777' : '#2b70f5'}
        />
      ))}
    </Svg>
  );
}

/** The person as a 3D figure that can be turned with a finger. */
export default function BodyFigure3D(props: Props) {
  const { pose, joint, width, height, label } = props;
  const [failed, setFailed] = useState(false);
  const [yaw, setYaw] = useState(0);
  const scene = useRef<Scene | null>(null);
  const latest = useRef({ pose, joint, yaw });
  const drag = useRef({ x: 0, yaw: 0 });

  useEffect(() => {
    latest.current = { pose, joint, yaw };
    scene.current?.draw(pose, joint, yaw);
  }, [pose, joint, yaw]);

  useEffect(
    () => () => {
      scene.current?.dispose();
      scene.current = null;
    },
    []
  );

  const onContextCreate = useCallback((gl: ExpoWebGLRenderingContext) => {
    try {
      scene.current = createScene(gl);
      const now = latest.current;
      scene.current.draw(now.pose, now.joint, now.yaw);
    } catch {
      setFailed(true);
    }
  }, []);

  return (
    <View
      onStartShouldSetResponder={() => true}
      onResponderGrant={(e) => {
        drag.current = { x: e.nativeEvent.pageX, yaw };
      }}
      onResponderMove={(e) =>
        setYaw(
          drag.current.yaw - (e.nativeEvent.pageX - drag.current.x) * 0.012
        )
      }
      style={{ width, height }}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
    >
      {failed ? (
        <FlatFigure {...props} yaw={yaw} />
      ) : (
        <GLView
          style={{ width, height }}
          onContextCreate={onContextCreate}
          pointerEvents="none"
        />
      )}
    </View>
  );
}
