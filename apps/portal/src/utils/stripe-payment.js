let loading;

function loadStripe() {
  if (window.Stripe) {
    return Promise.resolve(window.Stripe);
  }
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const fail = () => {
      clearTimeout(timeout);
      script.remove();
      reject(new Error('Could not load Stripe.js'));
    };
    const timeout = setTimeout(fail, 15000);
    script.src = 'https://js.stripe.com/v3/';
    script.async = true;
    script.onerror = fail;
    script.onload = () => {
      if (!window.Stripe) {
        return fail();
      }
      clearTimeout(timeout);
      resolve(window.Stripe);
    };
    document.head.appendChild(script);
  }).catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

export async function verifyUpgradePayment({ publicKey, clientSecret }) {
  const Stripe = await loadStripe();
  const { error } = await Stripe(publicKey).handleNextAction({ clientSecret });
  if (error) {
    // Stripe.js errors can include the PaymentIntent, so do not pass them up the stack.
    throw new Error('Stripe payment verification did not complete');
  }
}
