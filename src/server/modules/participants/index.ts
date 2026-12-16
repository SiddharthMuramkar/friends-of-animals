// The participants module: an adult takes part on their own. They
// register themselves for a competition (a profile of their own with an
// FOA Participant ID), pay its fee as a payment batch of one on the
// payments module's machinery, and see their registrations on the
// participant dashboard. Its use cases join `as(actor)` through
// `participantsUseCases`. Minors and guardians arrive.

import type { UseCaseContext } from "../../use-cases";
import {
  confirmMyPayment,
  type ConfirmMyPaymentInput,
} from "./confirm-my-payment";
import {
  getMyPaymentReceipt,
  type GetMyPaymentReceiptInput,
} from "./get-my-payment-receipt";
import {
  hasMyRegistrations,
  listMyRegistrations,
} from "./list-my-registrations";
import {
  payForMyRegistration,
  type PayForMyRegistrationInput,
} from "./pay-for-my-registration";
import {
  payMyTestCheckout,
  type PayMyTestCheckoutInput,
} from "./pay-my-test-checkout";
import { individualRegistrationForm } from "./registration-form";
import {
  registerAsIndividual,
  type RegisterAsIndividualInput,
} from "./register-as-individual";

export type {
  ConfirmMyPaymentInput,
  ConfirmMyPaymentResult,
} from "./confirm-my-payment";
export type {
  GetMyPaymentReceiptInput,
  GetMyPaymentReceiptResult,
  IndividualPaymentReceipt,
} from "./get-my-payment-receipt";
export type { IndividualRegistrationRefusal } from "./domain/individual-eligibility";
export type { MyRegistration } from "./list-my-registrations";
export type { IndividualRegistrationForm } from "./registration-form";
export type {
  PayForMyRegistrationInput,
  PayForMyRegistrationResult,
} from "./pay-for-my-registration";
export type {
  PayMyTestCheckoutInput,
  PayMyTestCheckoutResult,
} from "./pay-my-test-checkout";
export type {
  RegisterAsIndividualInput,
  RegisterAsIndividualResult,
} from "./register-as-individual";

export const participantsUseCases = (ctx: UseCaseContext) => ({
  registerAsIndividual: (input: RegisterAsIndividualInput) =>
    registerAsIndividual(ctx, input),
  payForMyRegistration: (input: PayForMyRegistrationInput) =>
    payForMyRegistration(ctx, input),
  confirmMyPayment: (input: ConfirmMyPaymentInput) =>
    confirmMyPayment(ctx, input),
  payMyTestCheckout: (input: PayMyTestCheckoutInput) =>
    payMyTestCheckout(ctx, input),
  listMyRegistrations: () => listMyRegistrations(ctx),
  hasMyRegistrations: () => hasMyRegistrations(ctx),
  getMyPaymentReceipt: (input: GetMyPaymentReceiptInput) =>
    getMyPaymentReceipt(ctx, input),
  individualRegistrationForm: (input: {
    competitionSlug: string;
    forChildId?: string;
  }) => individualRegistrationForm(ctx, input),
});
