use ashpd::desktop::screencast::{CursorMode, Screencast, SelectSourcesOptions, SourceType};
use ashpd::desktop::{CreateSessionOptions, PersistMode, Session};
use pipewire as pw;
use pw::spa;
use spa::param::video::{VideoFormat, VideoInfoRaw};
use std::io::Write;
use std::net::TcpStream;
use std::os::fd::OwnedFd;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

static PICKED: LazyLock<Mutex<Option<Picked>>> = LazyLock::new(Mutex::default);
static RUNNING: LazyLock<Mutex<Option<pw::channel::Sender<()>>>> = LazyLock::new(Mutex::default);

struct Picked {
  fd: OwnedFd,
  node: u32,
  height: u32,
  fps: u32,
  portal: Screencast,
  session: Session<Screencast>,
}

struct Feed {
  info: VideoInfoRaw,
  out: TcpStream,
  quit: pw::main_loop::MainLoopRc,
  height: u32,
  pace: Duration,
  last: Instant,
}

async fn pick(window: bool, height: u32, fps: u32) -> Result<Picked, String> {
  let fail = |error: ashpd::Error| error.to_string();
  let portal = Screencast::new().await.map_err(fail)?;
  let session = portal.create_session(CreateSessionOptions::default()).await.map_err(fail)?;
  let sources = SelectSourcesOptions::default().set_cursor_mode(CursorMode::EMBEDDED).set_sources([SourceType::MONITOR, SourceType::WINDOW][window as usize]).set_multiple(false).set_persist_mode(PersistMode::DoNot);
  portal.select_sources(&session, sources).await.map_err(fail)?.response().map_err(|_| "cancelled".to_owned())?;
  let streams = portal.start(&session, None, Default::default()).await.map_err(fail)?.response().map_err(|_| "cancelled".to_owned())?;
  let node = streams.streams().first().ok_or("cancelled")?.pipe_wire_node_id();
  let fd = portal.open_pipe_wire_remote(&session, Default::default()).await.map_err(fail)?;
  Ok(Picked { fd, node, height, fps, portal, session })
}

fn format() -> Vec<u8> {
  let object = spa::pod::object!(
    spa::utils::SpaTypes::ObjectParamFormat,
    spa::param::ParamType::EnumFormat,
    spa::pod::property!(spa::param::format::FormatProperties::MediaType, Id, spa::param::format::MediaType::Video),
    spa::pod::property!(spa::param::format::FormatProperties::MediaSubtype, Id, spa::param::format::MediaSubtype::Raw),
    spa::pod::property!(spa::param::format::FormatProperties::VideoFormat, Choice, Enum, Id, VideoFormat::BGRx, VideoFormat::BGRx, VideoFormat::BGRA, VideoFormat::RGBx, VideoFormat::RGBA),
    spa::pod::property!(
      spa::param::format::FormatProperties::VideoSize,
      Choice,
      Range,
      Rectangle,
      spa::utils::Rectangle { width: 1920, height: 1080 },
      spa::utils::Rectangle { width: 1, height: 1 },
      spa::utils::Rectangle { width: 8192, height: 8192 }
    ),
    spa::pod::property!(
      spa::param::format::FormatProperties::VideoFramerate,
      Choice,
      Range,
      Fraction,
      spa::utils::Fraction { num: 60, denom: 1 },
      spa::utils::Fraction { num: 0, denom: 1 },
      spa::utils::Fraction { num: 240, denom: 1 }
    ),
  );
  spa::pod::serialize::PodSerializer::serialize(std::io::Cursor::new(Vec::new()), &spa::pod::Value::Object(object)).map(|written| written.0.into_inner()).unwrap_or_default()
}

fn fit(width: u32, height: u32, wanted: u32) -> (usize, usize) {
  let tall = [wanted, height][(wanted == 0 || wanted >= height) as usize];
  (((width as u64 * tall as u64 / height.max(1) as u64) as usize & !1).max(2), (tall as usize & !1).max(2))
}

fn pack(info: &VideoInfoRaw, bytes: &[u8], stride: usize, wanted: u32) -> Option<Vec<u8>> {
  let (width, height) = (info.size().width, info.size().height);
  (width > 0 && height > 0 && bytes.len() >= stride * (height as usize - 1) + width as usize * 4).then_some(())?;
  let (red, blue) = [(2, 0), (0, 2)][matches!(info.format(), VideoFormat::RGBx | VideoFormat::RGBA) as usize];
  let (out_width, out_height) = fit(width, height, wanted);
  let columns: Vec<usize> = (0..out_width).map(|x| x * width as usize / out_width * 4).collect();
  let rows: Vec<usize> = (0..out_height).map(|y| y * height as usize / out_height * stride).collect();
  let luma = out_width * out_height;
  let chroma = luma / 4;
  let mut out = vec![0u8; 8 + luma + chroma * 2];
  out[..4].copy_from_slice(&(out_width as u32).to_le_bytes());
  out[4..8].copy_from_slice(&(out_height as u32).to_le_bytes());
  let (y_plane, rest) = out[8..].split_at_mut(luma);
  let (u_plane, v_plane) = rest.split_at_mut(chroma);
  let rgb = |at: usize| (bytes[at + red] as i32, bytes[at + 1] as i32, bytes[at + blue] as i32);
  rows.iter().enumerate().for_each(|(y, row)| {
    columns.iter().enumerate().for_each(|(x, column)| {
      let (r, g, b) = rgb(row + column);
      y_plane[y * out_width + x] = (((66 * r + 129 * g + 25 * b + 128) >> 8) + 16) as u8;
    })
  });
  rows.iter().step_by(2).enumerate().for_each(|(y, row)| {
    columns.iter().step_by(2).enumerate().for_each(|(x, column)| {
      let (r, g, b) = rgb(row + column);
      let at = y * (out_width / 2) + x;
      u_plane[at] = (((-38 * r - 74 * g + 112 * b + 128) >> 8) + 128) as u8;
      v_plane[at] = (((112 * r - 94 * g - 18 * b + 128) >> 8) + 128) as u8;
    })
  });
  Some(out)
}

fn run(picked: Picked, out: TcpStream, stop: pw::channel::Receiver<()>) -> Result<(), pw::Error> {
  pw::init();
  let mainloop = pw::main_loop::MainLoopRc::new(None)?;
  let context = pw::context::ContextRc::new(&mainloop, None)?;
  let core = context.connect_fd_rc(picked.fd, None)?;
  let stream = pw::stream::StreamBox::new(&core, "skye-screen", pw::properties::properties! { *pw::keys::MEDIA_TYPE => "Video", *pw::keys::MEDIA_CATEGORY => "Capture", *pw::keys::MEDIA_ROLE => "Screen" })?;
  let pace = Duration::from_secs_f64(1.0 / picked.fps.clamp(1, 120) as f64);
  let feed = Feed { info: VideoInfoRaw::default(), out, quit: mainloop.clone(), height: picked.height, pace, last: Instant::now() - pace };
  let _listener = stream
    .add_local_listener_with_user_data(feed)
    .param_changed(|_, feed, id, param| {
      param.filter(|_| id == spa::param::ParamType::Format.as_raw()).map(|param| feed.info.parse(param));
    })
    .state_changed(|_, feed, _, state| {
      matches!(state, pw::stream::StreamState::Error(_) | pw::stream::StreamState::Unconnected).then(|| feed.quit.quit());
    })
    .process(|stream, feed| {
      let Some(mut buffer) = stream.dequeue_buffer() else { return };
      let due = feed.last.elapsed() >= feed.pace;
      let packed = due.then(|| buffer.datas_mut().first_mut()).flatten().and_then(|data| {
        let (offset, size, stride) = (data.chunk().offset() as usize, data.chunk().size() as usize, data.chunk().stride().max(0) as usize);
        let bytes = data.data()?;
        let end = (offset + size).min(bytes.len());
        pack(&feed.info, &bytes[offset.min(end)..end], stride.max(feed.info.size().width as usize * 4), feed.height)
      });
      packed.map(|frame| (feed.last = Instant::now(), feed.out.write_all(&frame).is_err().then(|| feed.quit.quit())));
    })
    .register()?;
  let values = format();
  let mut params = [spa::pod::Pod::from_bytes(&values).ok_or(pw::Error::CreationFailed)?];
  stream.connect(spa::utils::Direction::Input, Some(picked.node), pw::stream::StreamFlags::AUTOCONNECT | pw::stream::StreamFlags::MAP_BUFFERS, &mut params)?;
  let quitter = mainloop.clone();
  let _stop = stop.attach(mainloop.loop_(), move |_| quitter.quit());
  mainloop.run();
  let _ = tauri::async_runtime::block_on(picked.session.close());
  drop(picked.portal);
  Ok(())
}

fn stop() {
  PICKED.lock().ok().and_then(|mut picked| picked.take());
  RUNNING.lock().ok().and_then(|mut running| running.take()).map(|sender| sender.send(()));
}

pub fn feed(mut out: TcpStream) -> Result<(), String> {
  let picked = PICKED.lock().map_err(|error| error.to_string())?.take().ok_or("not_picked")?;
  write!(out, "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nCache-Control: no-store\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n").map_err(|error| error.to_string())?;
  let _ = out.set_nodelay(true);
  let (sender, receiver) = pw::channel::channel::<()>();
  *RUNNING.lock().map_err(|error| error.to_string())? = Some(sender);
  run(picked, out, receiver).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn screen_video_capture(window: bool, height: u32, fps: u32) -> Result<(), String> {
  stop();
  let picked = pick(window, height, fps).await?;
  *PICKED.lock().map_err(|error| error.to_string())? = Some(picked);
  Ok(())
}

#[tauri::command]
pub fn screen_video_release() {
  stop();
}
