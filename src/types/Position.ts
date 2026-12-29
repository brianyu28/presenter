export interface Position {
  readonly x: number;
  readonly y: number;
}

export function Position(props: Partial<Position> | null = null): Position {
  const { x = 0, y = 0 } = props ?? {};
  return { x, y };
}

export const DEFAULT_POSITION = Position();
