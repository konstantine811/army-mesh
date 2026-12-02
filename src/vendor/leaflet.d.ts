export type LatLngTuple = [number, number];
export interface Layer { addTo(map: Map | LayerGroup): this; bindPopup(content: HTMLElement): this; openPopup(): this; }
export interface LayerGroup extends Layer { clearLayers(): this; }
export interface Map { setView(point: LatLngTuple, zoom: number): this; fitBounds(points: LatLngTuple[], options?: object): this; invalidateSize(): this; remove(): void; }
export function map(element: HTMLElement, options?: object): Map;
export function layerGroup(): LayerGroup;
export function tileLayer(url: string, options?: object): Layer;
export function circleMarker(point: LatLngTuple, options?: object): Layer;
