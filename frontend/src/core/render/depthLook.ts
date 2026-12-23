// How a depth image is coloured (its colour ramp and range), shared by the camera panels and the 3D projection without
// the WebGL that draws it (core/render/depth.ts, loaded when a depth image is first drawn).
export interface DepthLook {
    colormap: string
    /** meters; null = automatic (2nd–98th percentile of valid depth, eased) */
    near: number | null
    far: number | null
}

export const DEFAULT_DEPTH_LOOK: DepthLook = { colormap: "turbo", near: null, far: null }
export const DEPTH_COLORMAPS = ["turbo", "magma", "plasma", "memworld", "grayscale"]
