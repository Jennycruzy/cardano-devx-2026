import { Route, Routes, Navigate } from "react-router-dom";
import { AppProvider } from "./app/state";
import { AppLayout } from "./components/Chrome";
import Landing from "./pages/Landing";
import Board from "./pages/Board";
import QuestionPage from "./pages/QuestionPage";
import Bets from "./pages/Bets";
import Ask from "./pages/Ask";
import Replay from "./pages/Replay";
import How from "./pages/How";
import Start from "./pages/Start";
import Uses from "./pages/Uses";

export default function App() {
  return (
    <AppProvider>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/app" element={<AppLayout />}>
          <Route index element={<Board />} />
          <Route path="start" element={<Start />} />
          <Route path="q/:id" element={<QuestionPage />} />
          <Route path="bets" element={<Bets />} />
          <Route path="ask" element={<Ask />} />
          <Route path="replay" element={<Replay />} />
          <Route path="uses" element={<Uses />} />
          <Route path="how" element={<How />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </AppProvider>
  );
}
