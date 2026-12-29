"use client";
import { createContext, useContext } from "react";
import { termsFor, type Terms } from "@/shared/terms";

/** The words of the database on screen, for parts that don't get the database itself handed down. */
export const TermsContext = createContext<Terms>(termsFor(undefined));
export const useTerms = () => useContext(TermsContext);
