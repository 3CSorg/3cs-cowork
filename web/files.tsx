"use client";

import { useState } from "react";
import { compressPicture } from "./compress.ts";
import { LIMITS } from "./shared.ts";
import type { FileInfo } from "./shared.ts";
import { errorText, fileSize, t } from "./i18n.ts";
import { ApiError, api, projectPath, state, update } from "./store.ts";
import { Icon } from "./ui.tsx";
import { Viewer } from "./viewer.tsx";

/** A file added to a message that is not sent yet. */
export interface Upload {
	name: string;
	size: number;
	/** Set once the server has it. */
	file?: FileInfo;
	error?: string;
}

/** Uploads files right away, so sending the message is quick. */
export function addFiles(roomId: number, picked: Iterable<File>): void {
	const uploads = [...picked].map((source) => {
		const upload: Upload = { name: source.name, size: source.size };
		void send(roomId, source, upload);
		return upload;
	});
	state.uploads.set(roomId, [...(state.uploads.get(roomId) ?? []), ...uploads]);
	update();
}

async function send(roomId: number, source: File, upload: Upload): Promise<void> {
	try {
		const file = await compressPicture(source);
		upload.name = file.name;
		upload.size = file.size;
		if (file.size > LIMITS.file) throw new ApiError("file_too_big");
		const path = `/rooms/${roomId}/files?name=${encodeURIComponent(file.name)}`;
		upload.file = await api<FileInfo>("POST", path, file);
	} catch (error) {
		upload.error = error instanceof ApiError ? error.code : "server_error";
	}
	update();
}

/** The files waiting to be sent. One that failed says why, and has to be removed first. */
export function Uploads({ roomId }: { roomId: number }) {
	const uploads = state.uploads.get(roomId) ?? [];
	if (uploads.length === 0) return null;
	const remove = (upload: Upload) => {
		state.uploads.set(
			roomId,
			(state.uploads.get(roomId) ?? []).filter((u) => u !== upload),
		);
		update();
	};
	return (
		<ul className="uploads" aria-label={t("files")}>
			{uploads.map((upload, index) => (
				<li key={index} className={upload.error ? "failed" : ""}>
					{upload.file && isPicture(upload.file) ? (
						<img src={fileUrl(upload.file)} alt="" />
					) : (
						<Icon name="doc" />
					)}
					<span className="file-name">{upload.name}</span>
					<span className="muted" role="status">
						{upload.error ? errorText(upload.error) : upload.file ? fileSize(upload.size) : t("uploading")}
					</span>
					<button
						type="button"
						className="quiet square"
						aria-label={t("removeFile", { name: upload.name })}
						onClick={() => remove(upload)}
					>
						<Icon name="close" />
					</button>
				</li>
			))}
		</ul>
	);
}

/** The files of a message: pictures are shown, and open larger. The rest can be downloaded. */
export function Files({ files }: { files: FileInfo[] }) {
	const [open, setOpen] = useState<number | null>(null);
	const pictures = files.filter(isPicture);
	return (
		<>
			<ul className="files">
				{files.map((file) => (
					<li key={file.id}>
						{isPicture(file) ? (
							<a
								href={fileUrl(file)}
								title={file.name}
								onClick={(event) => {
									// Still a link, for those who do want a tab.
									if (event.ctrlKey || event.metaKey || event.shiftKey) return;
									event.preventDefault();
									setOpen(pictures.indexOf(file));
								}}
							>
								<img src={fileUrl(file)} alt={file.name} />
							</a>
						) : (
							<a className="file" href={fileUrl(file)} download={file.name}>
								<Icon name="doc" />
								<span className="file-name">{file.name}</span>
								<span className="muted">{fileSize(file.size)}</span>
							</a>
						)}
					</li>
				))}
			</ul>
			{open !== null && (
				<Viewer
					pictures={pictures.map((file) => ({ url: fileUrl(file), name: file.name }))}
					start={open}
					onClose={() => setOpen(null)}
				/>
			)}
		</>
	);
}

const isPicture = (file: FileInfo) => file.kind.startsWith("image/");

const fileUrl = (file: FileInfo) => projectPath(`/api/files/${file.id}`);
