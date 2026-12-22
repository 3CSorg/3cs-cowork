import { More } from "../../web/more.tsx";
import { PhoneOnly } from "../../web/phone-only.tsx";

export default function MorePage() {
	return (
		<PhoneOnly>
			<More />
		</PhoneOnly>
	);
}
