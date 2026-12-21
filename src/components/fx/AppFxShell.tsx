"use client";
import React from "react";
import CursorLayer from "./CursorLayer";
import { FxProvider } from "./FxProvider";

export default function AppFxShell({ children }: { children: React.ReactNode }) {
  return (
    <FxProvider>
      {children}
      <CursorLayer />
    </FxProvider>
  );
}
