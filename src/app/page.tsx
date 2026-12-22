import MealDiary from "./meal-diary";
import AccountGate from "./account";

export default function Home() {
  return <AccountGate><MealDiary /></AccountGate>;
}
