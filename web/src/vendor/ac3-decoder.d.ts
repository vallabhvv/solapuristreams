interface Decoder {
  HEAPU8: Uint8Array;
  _init_decoder(codec: 0 | 1): number;
  _configure_decode_packet(ctx: number, size: number): number;
  _send_decode_packet(ctx: number, pts: bigint): number;
  _receive_decoded_frame(ctx: number): number;
  _get_decoded_sample_count(ctx: number): number;
  _get_decoded_sample_rate(ctx: number): number;
  _get_decoded_channels(ctx: number): number;
  _get_decoded_plane_ptr(ctx: number, channel: number): number;
}
export default function load(): Promise<Decoder>;