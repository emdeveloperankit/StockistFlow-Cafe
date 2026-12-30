const months = "January February March April May June July August September October November December".split(" ");
export function formatOwnerAlert({ name, phone, bday, desk, pct, code, issued }) {
	const [day, month] = (bday || "").split("-");
	const birthday = bday ? Number(day) + " " + months[Number(month) - 1] : "Not provided";
	const mobile = /^\d{10}$/.test(phone) ? "+91 " + phone.slice(0, 2) + "XXXXXX" + phone.slice(-2) : "Not provided";
	const visit = new Date(issued + 198e5);
	const hour = visit.getUTCHours();
	const time = (hour % 12 || 12) + ":" + String(visit.getUTCMinutes()).padStart(2, "0") + (hour < 12 ? " AM" : " PM");
	const date = [
		visit.getUTCDate(),
		months[visit.getUTCMonth()],
		visit.getUTCFullYear()
	].join(" ");
	return [
		"🔔 *New Customer Registered*",
		"☕ *StockistFlow Cafe*",
		"",
		"👤 Name: " + name,
		"📱 Mobile: " + mobile,
		"🎂 Birthday: " + birthday,
		"🪑 Table: " + String(desk).padStart(2, "0"),
		"🎁 Discount: " + pct + "% OFF",
		"🎟️ Coupon: " + code,
		"🕐 Visit time: " + time + " IST",
		"📅 Visit date: " + date,
		"✅ Status: Successfully registered"
	].join("\n");
}
export async function notifyOwner(env, registration) {
  return sendWhatsApp(env, env.WA_OWNER, formatOwnerAlert(registration));
}

export async function notifyCustomer(env, registration, expiry) {
  const { name, phone, desk, pct, code } = registration;
  const message = [
    '*StockistFlow Cafe*',
    'Hi ' + name + '! Your coupon is ready.',
    'Discount: ' + pct + '% OFF',
    'Coupon: ' + code.slice(0, 5) + '-' + code.slice(5),
    'Table: ' + desk,
    'Valid until ' + expiry + ' IST',
    'Show this code at the counter. Minimum bill ₹499. Maximum discount ₹150.'
  ].join('\n');
  return sendWhatsApp(env, '91' + phone, message);
}

export async function thankCustomer(env, customer, link) {
  const message = [
    '*StockistFlow Cafe*',
    'Thank you for visiting, ' + customer.name + '! ❤️',
    'We’d love to hear about your experience.',
    'Share your review on Google Maps (optional)',
    link
  ].join('\n');
  return sendWhatsApp(env, '91' + customer.phone, message);
}

async function sendWhatsApp(env, recipient, message) {
	const { WA_TEST_PHONE_ID: sender, WA_TEST_TOKEN: token } = env;
	if (!token || !/^\d{6,24}$/.test(sender) || !/^[1-9]\d{7,14}$/.test(recipient)) return { status: "unconfigured" };
	try {
		const response = await fetch("https://graph.facebook.com/v25.0/" + sender + "/messages", {
			method: "POST",
			redirect: "manual",
			signal: AbortSignal.timeout(8e3),
			headers: {
				Authorization: "Bearer " + token,
				"Content-Type": "application/json"
			},
			body: JSON.stringify({
				messaging_product: "whatsapp",
				to: recipient,
				type: "text",
				text: {
					preview_url: false,
					body: message
				}
			})
		});
		const result = await response.json().catch(() => ({}));
		if (!result.messages && !result.error) return {
			status: "invalid_response",
			http: response.status
		};
		if (!response.ok || !result.messages?.[0]?.id) return {
			status: "rejected",
			http: response.status,
			code: Number(result.error?.code) || 0,
			subcode: Number(result.error?.error_subcode) || 0
		};
		return {
			status: "accepted",
			id: result.messages[0].id
		};
	} catch (e) {
		return {
			status: "network_error",
			reason: e.name
		};
	}
}
