export interface Size {
  readonly height: number;
  readonly width: number;
}

export function Size(props: Partial<Size> | null = null): Size {
  const { height = 0, width = 0 } = props ?? {};
  return { height, width };
}

export const DEFAULT_SIZE: Size = Size({ width: 0, height: 0 });
