import {z} from 'zod';

export const zoomRequestSchema = z.strictObject({});

export interface Zoomable {
	getZoomFactor(): number;
	setZoomLevel(level: number): void;
}

export function getZoomPercent(contents: Zoomable): number {
	return Math.round(contents.getZoomFactor() * 100);
}

export function resetZoom(contents: Zoomable): number {
	contents.setZoomLevel(0);
	return 100;
}
