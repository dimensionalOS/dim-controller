// Which CameraInfo a camera's picture is undistorted with (the drawing is core/render/undistort.ts, WebGL2, loaded when
// undistort is first on).
import type { Topic } from "../transport.ts"
import { cameraInfoFor } from "../video.ts"

/** The CameraInfo an image is undistorted with: the one picked by hand, else `<image>_info` (/depth_image → /depth_image_info),
 * else the nearest-named camera_info (cameraInfoFor, with the profile's own picks). */
export function undistortInfoFor(image: Topic, topics: Topic[], picked: string | undefined, profileInfos: Record<string, string>): Topic | null {
    const infos = topics.filter((topic) => topic.type === "sensor_msgs.CameraInfo")
    if (picked) {
        return infos.find((topic) => topic.name === picked) ?? null
    }
    return infos.find((topic) => topic.name === `${image.name}_info`) ?? cameraInfoFor(image, infos, profileInfos)
}
