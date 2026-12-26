import {type IpcMainInvokeEvent, ipcMain, type WebContents} from 'electron';
import type {z} from 'zod';
import {handleRequest, type Sender} from '@/main/ipc/handle-request';

function senderOf(event: IpcMainInvokeEvent): Sender {
	const frame = event.senderFrame;
	return {
		url: frame?.url,
		isMainFrame: frame !== null && frame === event.sender.mainFrame,
	};
}

export function registerHandler<Request, Value>(
	channel: string,
	schema: z.ZodType<Request>,
	handler: (request: Request) => Value | Promise<Value>,
	allowedOrigins: readonly string[],
	scope = ipcMain,
): void {
	scope.handle(channel, (event, payload: unknown) =>
		handleRequest({
			sender: senderOf(event),
			payload,
			schema,
			handler,
			allowedOrigins,
		}),
	);
}

/** Like registerHandler, for a handler that acts on the window that asked. */
export function registerSenderHandler<Request, Value>(
	channel: string,
	schema: z.ZodType<Request>,
	handler: (request: Request, sender: WebContents) => Value | Promise<Value>,
	allowedOrigins: readonly string[],
): void {
	ipcMain.handle(channel, (event, payload: unknown) =>
		handleRequest({
			sender: senderOf(event),
			payload,
			schema,
			handler: request => handler(request, event.sender),
			allowedOrigins,
		}),
	);
}
