import { PeopleView } from "../../web/people.tsx";
import { PhoneOnly } from "../../web/phone-only.tsx";

export default function PeoplePage() {
	return (
		<PhoneOnly>
			<PeopleView />
		</PhoneOnly>
	);
}
