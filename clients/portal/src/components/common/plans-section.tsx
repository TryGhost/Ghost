import { isCookiesDisabled } from '../../utils/helpers';
import ProductsSection, { ChangeProductSection } from './products-section';
import type {
  ChangePlanSelectHandler,
  ChooseSignupHandler,
  ProductsSectionProduct,
} from './products-section';

export type MultipleProductsPlansSectionProps = {
  products: ProductsSectionProduct[];
  selectedPlan?: string | null | undefined;
  onPlanSelect: ChangePlanSelectHandler;
  onPlanCheckout?: ChooseSignupHandler | undefined;
  changePlan?: boolean | undefined;
};

export function MultipleProductsPlansSection({
  products,
  selectedPlan,
  onPlanSelect,
  onPlanCheckout,
  changePlan = false,
}: MultipleProductsPlansSectionProps) {
  const cookiesDisabled = isCookiesDisabled();
  /**Don't allow plans selection if cookies are disabled */
  if (cookiesDisabled) {
    onPlanSelect = () => {};
  }

  if (changePlan) {
    return (
      <section className="gh-portal-plans">
        <div>
          <ChangeProductSection
            products={products}
            selectedPlan={selectedPlan}
            type="changePlan"
            onPlanSelect={onPlanSelect}
          />
        </div>
      </section>
    );
  }

  return (
    <section className="gh-portal-plans">
      <div>
        <ProductsSection
          handleChooseSignup={(...args) => {
            if (!onPlanCheckout) {
              throw new TypeError('Checkout handler is required for upgrades');
            }
            onPlanCheckout(...args);
          }}
          products={products}
          type="upgrade"
          onPlanSelect={onPlanSelect}
        />
      </div>
    </section>
  );
}
