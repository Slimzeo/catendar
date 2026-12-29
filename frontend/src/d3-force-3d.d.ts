// The 3.0.6 package ships JavaScript only. Declare the 3D API used by the orbit solver.
declare module 'd3-force-3d' {
  interface SimulationNode {
    x: number
    y: number
    z: number
    vx: number
    vy: number
    vz: number
    fx?: number
    fy?: number
    fz?: number
  }

  interface Force {
    (alpha: number): void
  }

  interface StrengthForce extends Force {
    strength(value: number): this
  }

  interface Simulation {
    stop(): this
    tick(iterations?: number): this
    alphaDecay(value: number): this
    velocityDecay(value: number): this
    force(name: string, force: Force): this
  }

  interface LinkForce<Node> extends StrengthForce {
    id(accessor: (node: Node) => number): this
    distance(value: number): this
  }

  interface CollisionForce extends StrengthForce {
    iterations(value: number): this
  }

  type Coordinate<Node> = (node: Node) => number

  export function forceSimulation(nodes: SimulationNode[], dimensions: 3): Simulation
  export function forceLink<Node extends SimulationNode>(
    links: { source: number | Node; target: number | Node }[]
  ): LinkForce<Node>
  export function forceCollide(radius: number): CollisionForce
  export function forceManyBody(): StrengthForce
  export function forceX<Node extends SimulationNode>(coordinate: Coordinate<Node>): StrengthForce
  export function forceY<Node extends SimulationNode>(coordinate: Coordinate<Node>): StrengthForce
  export function forceZ<Node extends SimulationNode>(coordinate: Coordinate<Node>): StrengthForce
}
