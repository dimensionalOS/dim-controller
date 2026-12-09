//! A page's own location (the browser's Geolocation API, Recording options → Advanced → Device GPS) as dimos messages:
//! each fix becomes a sensor_msgs.NavSatFix on /device_gps, and its speed and heading, when the device gives them, a
//! geometry_msgs.TwistStamped on /device_gps_velocity (east, north, up: the ROS GPS drivers' `vel`).

use serde::Deserialize;

pub const FIX_TOPIC: &str = "/device_gps";
pub const VELOCITY_TOPIC: &str = "/device_gps_velocity";
pub const FIX_TYPE: &str = "sensor_msgs.NavSatFix";
pub const VELOCITY_TYPE: &str = "geometry_msgs.TwistStamped";

/// One GeolocationPosition, as the page sends it (its fields, unchanged).
#[derive(Deserialize, Debug, Clone)]
pub struct Fix {
    /// when the device took it, ms since the epoch (the device's clock)
    pub timestamp: f64,
    pub latitude: f64,
    pub longitude: f64,
    /// metres, 95% confidence radius
    pub accuracy: f64,
    /// metres above the WGS84 ellipsoid
    pub altitude: Option<f64>,
    /// metres, 95% confidence
    #[serde(rename = "altitudeAccuracy")]
    pub altitude_accuracy: Option<f64>,
    /// degrees clockwise from true north
    pub heading: Option<f64>,
    /// metres per second
    pub speed: Option<f64>,
}

// sensor_msgs/NavSatFix constants
const STATUS_FIX: i8 = 0;
const COVARIANCE_TYPE_APPROXIMATED: u8 = 1;
const COVARIANCE_TYPE_DIAGONAL_KNOWN: u8 = 2;
// a 95% radius / bound over the standard deviation: 2D (chi-square, 2 dof) and 1D
const HORIZONTAL_95: f64 = 2.447_746_830_680_816;
const VERTICAL_95: f64 = 1.959_963_984_540_054;

fn header(out: &mut Vec<u8>, seq: u32, timestamp_ms: f64) {
    let nanos = (timestamp_ms.max(0.0) * 1e6) as u64;
    out.extend_from_slice(&(seq as i32).to_be_bytes());
    out.extend_from_slice(&((nanos / 1_000_000_000) as i32).to_be_bytes());
    out.extend_from_slice(&((nanos % 1_000_000_000) as i32).to_be_bytes());
    // frame_id: none, the device isn't in the robot's tf tree (an LCM string: length with its NUL, bytes, NUL)
    out.extend_from_slice(&1i32.to_be_bytes());
    out.push(0);
}

/// The fix as a dimos sensor_msgs.NavSatFix (LCM). The 95% accuracies become variances; an unknown altitude is NaN
/// (as ROS has it), and its variance too, with the covariance then only approximated.
pub fn nav_sat_fix(fix: &Fix, seq: u32) -> Vec<u8> {
    let mut out = Vec::with_capacity(160);
    out.extend_from_slice(&crate::msgs::NAV_SAT_FIX_FINGERPRINT);
    header(&mut out, seq, fix.timestamp);
    out.push(STATUS_FIX as u8);
    // service: which constellations, which the browser doesn't say
    out.extend_from_slice(&0i16.to_be_bytes());
    let horizontal = (fix.accuracy / HORIZONTAL_95).powi(2);
    let vertical = fix.altitude.and(fix.altitude_accuracy).map_or(f64::NAN, |accuracy| (accuracy / VERTICAL_95).powi(2));
    let covariance = [horizontal, 0.0, 0.0, 0.0, horizontal, 0.0, 0.0, 0.0, vertical];
    for value in [fix.latitude, fix.longitude, fix.altitude.unwrap_or(f64::NAN)].iter().chain(covariance.iter()) {
        out.extend_from_slice(&value.to_be_bytes());
    }
    out.push(if vertical.is_nan() { COVARIANCE_TYPE_APPROXIMATED } else { COVARIANCE_TYPE_DIAGONAL_KNOWN });
    out
}

/// The fix's speed and heading as a dimos geometry_msgs.TwistStamped (LCM), linear = (east, north, 0) m/s; none when
/// the device gave no speed. A device standing still has no heading (NaN), which is zero velocity.
pub fn velocity(fix: &Fix, seq: u32) -> Option<Vec<u8>> {
    let speed = fix.speed.filter(|speed| speed.is_finite())?;
    let (east, north) = match fix.heading.filter(|heading| heading.is_finite()) {
        Some(heading) => (speed * heading.to_radians().sin(), speed * heading.to_radians().cos()),
        None if speed == 0.0 => (0.0, 0.0),
        None => return None,
    };
    let mut out = Vec::with_capacity(80);
    out.extend_from_slice(&crate::msgs::TWIST_STAMPED_FINGERPRINT);
    header(&mut out, seq, fix.timestamp);
    for value in [east, north, 0.0, 0.0, 0.0, 0.0] {
        out.extend_from_slice(&f64::to_be_bytes(value));
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fix() -> Fix {
        Fix {
            timestamp: 17_500.000_005,
            latitude: 37.7749,
            longitude: -122.4194,
            accuracy: HORIZONTAL_95 * 3.0,
            altitude: Some(12.5),
            altitude_accuracy: Some(VERTICAL_95 * 2.0),
            heading: Some(90.0),
            speed: Some(1.5),
        }
    }

    /// What the recorder writes is what dimos reads: the ROS 2 conversion (checked against dimos's own encoding in
    /// cdr.rs) takes it, field by field.
    #[test]
    fn a_fix_is_a_nav_sat_fix_dimos_reads() {
        let bytes = nav_sat_fix(&fix(), 7);
        let mut reader = crate::msgs::Reader::new(&bytes);
        reader.expect_fingerprint(&crate::msgs::NAV_SAT_FIX_FINGERPRINT).unwrap();
        assert_eq!(reader.i32().unwrap(), 7);
        assert_eq!(reader.i32().unwrap(), 17);
        assert_eq!(reader.i32().unwrap(), 500_000_005);
        assert_eq!(reader.string().unwrap(), "");
        reader.take(3).unwrap();
        let values: Vec<f64> = (0..12).map(|_| reader.f64().unwrap()).collect();
        assert_eq!(&values[..3], &[37.7749, -122.4194, 12.5]);
        assert!((values[3] - 9.0).abs() < 1e-9 && (values[7] - 9.0).abs() < 1e-9 && (values[11] - 4.0).abs() < 1e-9);
        assert_eq!(reader.take(1).unwrap(), &[COVARIANCE_TYPE_DIAGONAL_KNOWN]);
        assert!(crate::cdr::to_ros2(FIX_TYPE, &bytes).is_some());
    }

    #[test]
    fn no_altitude_is_nan_and_an_approximated_covariance() {
        let bytes = nav_sat_fix(&Fix { altitude: None, altitude_accuracy: None, ..fix() }, 0);
        assert!(f64::from_be_bytes(bytes[bytes.len() - 81..bytes.len() - 73].try_into().unwrap()).is_nan());
        assert_eq!(bytes[bytes.len() - 1], COVARIANCE_TYPE_APPROXIMATED);
    }

    #[test]
    fn speed_and_heading_are_east_and_north() {
        let bytes = velocity(&fix(), 0).unwrap();
        assert!(crate::cdr::to_ros2(VELOCITY_TYPE, &bytes).is_some());
        let linear: Vec<f64> = bytes[bytes.len() - 48..bytes.len() - 24].chunks(8).map(|b| f64::from_be_bytes(b.try_into().unwrap())).collect();
        assert!((linear[0] - 1.5).abs() < 1e-9 && linear[1].abs() < 1e-9);
        assert!(velocity(&Fix { speed: None, ..fix() }, 0).is_none());
        assert!(velocity(&Fix { speed: Some(0.0), heading: None, ..fix() }, 0).is_some());
        assert!(velocity(&Fix { speed: Some(2.0), heading: None, ..fix() }, 0).is_none());
    }
}
