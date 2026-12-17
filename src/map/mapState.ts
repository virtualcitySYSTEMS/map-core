/**
 * The state of a map.
 * State machine: inactive <-> loading -> active -> inactive
 * A map, which cannot be initialized, is failed. This is final: a new instance is needed to try again.
 */
enum MapState {
  INACTIVE = 1,
  ACTIVE = 2,
  LOADING = 4,
  FAILED = 8,
}

export default MapState;
