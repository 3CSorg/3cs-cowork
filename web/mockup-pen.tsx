import { type Pen, type PenPoint, penLine } from "./pen.ts";

/** The line under the pen, its points and their handles, over the canvas. */
export function PenView(props: {
	pen: Pen;
	/** Where the next point would go. */
	aim: { x: number; y: number } | null;
	at: (x: number, y: number) => [number, number];
}) {
	const { pen, aim, at } = props;
	const { points, closed } = pen;
	const text = (x: number, y: number) => at(x, y).join(" ");
	const last = points.length - 1;
	const handle = (p: PenPoint, i: number, part: "after" | "before") => {
		const [dx, dy] = part === "after" ? [p.dx ?? 0, p.dy ?? 0] : [p.bx ?? -(p.dx ?? 0), p.by ?? -(p.dy ?? 0)];
		if (!dx && !dy) return null;
		const [[x1, y1], [x2, y2]] = [at(p.x, p.y), at(p.x + dx, p.y + dy)];
		return (
			<g key={part} className="handle">
				<path d={`M${x1} ${y1}L${x2} ${y2}`} />
				<circle cx={x2} cy={y2} r={3.5} data-pen={pen.shape && `${part} ${i}`} />
			</g>
		);
	};
	return (
		<svg className="pen" aria-hidden="true">
			<path className="line" d={penLine(points, closed, text)} />
			{aim && !pen.shape && !closed && (
				<path className="aim" d={penLine([points[last]!, { ...aim, bx: 0, by: 0 }], false, text)} />
			)}
			{points.map((p, i) => {
				const [cx, cy] = at(p.x, p.y);
				return (
					<g key={i}>
						{(pen.shape || i === last) && (
							<>
								{handle(p, i, "before")}
								{handle(p, i, "after")}
							</>
						)}
						<circle
							className={!pen.shape && i === 0 && last > 0 ? "first" : ""}
							cx={cx}
							cy={cy}
							r={4.5}
							data-pen={`point ${i}`}
						/>
					</g>
				);
			})}
		</svg>
	);
}
