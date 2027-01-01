// Bios for demo providers. Each says what the person does, then what to tell them when booking.
// They never claim a licence, years of experience or reviews: nobody checked those, and a
// customer might rely on them. There are no photos either. The site draws a balloon with the
// person's initials instead of showing a stranger's face.

const FEMALE_SERVICES = new Set(["womens-haircut", "womens-hair-spa", "bridal-makeup", "eyebrow-threading", "facial", "makeup", "mehndi", "waxing", "nail-studio"]);
const MALE_SERVICES = new Set(["mens-haircut", "mens-hair-spa", "shaving"]);

// slug: [three ways to say what I do, three things worth telling me]
const BIOS = {
	"house-cleaning": [
		["I clean kitchens, bathrooms, floors and all the corners that get skipped.", "Regular cleans or one big reset, room by room.", "I start with the kitchen and bathroom, then dust and mop the rest."],
		["Tell me how many rooms there are and which one matters most.", "Let me know about pets, allergies or surfaces that need care.", "Moving in or out? Mention it, because empty homes need a deeper clean."]],
	"laundry": [
		["I wash, dry, iron and fold, and keep colours and whites apart.", "Everyday clothes, bedsheets and school uniforms, ironed and folded.", "I sort by fabric first, so delicate things get a gentle wash."],
		["Point out stains when I arrive. Fresh ones are easier to treat.", "Tell me if anything should only be dry-cleaned.", "A rough count of clothes helps me plan the time."]],
	"plumbing": [
		["I fix leaking taps, blocked drains and toilets that won't stop running.", "Leaks, low pressure and new bathroom fittings.", "I find where the water is coming from first, then show you what needs fixing."],
		["A photo of the leak in chat helps me bring the right parts.", "If water is spreading, close the main valve before I get there.", "Tell me which floor you're on and where the main valve is."]],
	"pest-control": [
		["I treat homes for cockroaches, ants, bedbugs and termites.", "I look for where pests get in, then treat those spots.", "Kitchens, cupboards and drains are where I start."],
		["Tell me about children, pets or anyone with asthma before I come.", "Say what you've seen and where. A photo helps.", "Please cover food and clear the area under the sink."]],
	"electrical-repair": [
		["I repair switches, sockets, fans and lights, and trace tripping circuits.", "Fan and light fitting, faulty switchboards and dead sockets.", "I switch off the supply, find the fault and explain it before I start."],
		["Tell me what stopped working and whether the power trips.", "If you smell burning, switch off the mains and don't touch the socket.", "Fitting something new? Send me the model or a photo."]],
	"computer-tech-repair": [
		["I sort out slow laptops, software trouble and Wi-Fi that keeps dropping.", "Laptop and desktop repairs, upgrades and clean set-ups.", "I check the simple things first, so you don't pay for parts you don't need."],
		["Back up anything important before I arrive, if you can.", "Send me the model and the exact error message.", "Tell me when it began and what changed just before."]],
	"cooking-help": [
		["I cook everyday home meals: dal, sabzi, rotis and rice, the way you like them.", "Weekday meals, tiffins and small family get-togethers.", "I can cook with you or for you, and I leave the kitchen clean."],
		["Tell me about allergies, and what you never eat.", "Let me know how many people, and how spicy.", "Share what's already in the kitchen and I'll plan around it."]],
	"gardening": [
		["I look after balconies, terraces and small gardens.", "Pruning, repotting, weeding and bringing tired plants back.", "I choose plants that suit your light, not just ones that look good on day one."],
		["Send a photo of the space and say how much sun it gets.", "Tell me about pets, since some plants aren't safe for them.", "Say how often you can water and I'll plan for that."]],
	"massage": [
		["I give full-body and back massages, at a pressure that suits you.", "Head, neck and shoulder massage for people who sit all day.", "Slow, quiet sessions. We talk about sore spots before we start."],
		["Tell me about injuries, surgery or pregnancy before you book.", "A clear space on the floor or a firm bed is all I need.", "Say if you'd like lighter pressure at any time."]],
	"moving-help": [
		["I pack, label, carry and load, one room at a time.", "House moves, single heavy items and furniture that has to come apart.", "Fragile things get wrapped first, and boxes are marked by room."],
		["Tell me the floors at both ends and whether there's a lift.", "List anything heavy or fragile, and send photos if you can.", "Keep documents and jewellery with you on the day."]],
	"painting": [
		["I paint rooms, ceilings and doors, and fill cracks before I start.", "One wall or a whole flat, with floors and furniture covered.", "Most of a good paint job is preparation, so that's where I spend time."],
		["Tell me the room size and whether the walls are damp.", "Try the colour on a small patch and see it in daylight first.", "Send photos of cracks or peeling so I can plan the repairs."]],
	"appliance-repair": [
		["I repair washing machines, fridges, ACs and microwaves.", "Machines that leak, won't cool, won't spin or won't start.", "I find the fault first, then you decide if it's worth repairing."],
		["Send the brand and model, usually on a sticker at the back.", "Tell me about noises, leaks or error codes.", "Still under warranty? Check that before booking me."]],
	"driver-service": [
		["I drive your car around the city or on longer trips.", "Airport runs, evenings out and full days of errands.", "Calm driving, no rushing, and I arrive before we need to leave."],
		["Tell me if the car is manual or automatic.", "Share the stops in advance so I can plan the route.", "Travelling with children or older people? Let me know and I'll allow more time."]],
	"mens-haircut": [
		["Fades, scissor cuts and tidy beard trims, at home.", "Simple, neat haircuts that still look right two weeks later.", "I ask how you style it day to day, then cut for that."],
		["A photo of a cut you liked says more than a number.", "A chair near a plug point is all I need.", "Booking for a child too? Mention it so I bring enough time."]],
	"mens-hair-spa": [
		["Oil massage, wash and conditioning for dry or tired hair.", "A slow head massage and a proper scalp clean.", "I choose the treatment after looking at your scalp and hair."],
		["Tell me about dandruff, itching or a sensitive scalp.", "Coloured your hair lately? Let me know first.", "Please don't use gel or wax that day."]],
	"shaving": [
		["Hot towel shaves and clean beard lines, at home.", "A slow, close shave with a fresh blade each time.", "Beard shaping or a full shave, whichever you prefer."],
		["Tell me if your skin reacts to foam or aftershave.", "Show me a photo of the beard shape you want.", "A chair with a headrest makes it more comfortable."]],
	"womens-haircut": [
		["Layers, trims, bobs and fringes, cut at home.", "Cuts that work with your natural texture, not against it.", "We agree on the length before I pick up the scissors."],
		["Send a photo of what you like, and one of your hair now.", "Tell me how much time you spend styling it in the morning.", "Let me know if you want it washed first."]],
	"womens-hair-spa": [
		["Oil massage, steam and deep conditioning for dry or frizzy hair.", "A relaxing hair treatment without the trip to the salon.", "I match the treatment to your hair: dry, oily, coloured or damaged."],
		["Tell me about recent colouring, smoothening or keratin.", "Mention scalp problems or allergies before you book.", "Long or thick hair needs more time, so let me know."]],
	"bridal-makeup": [
		["Bridal make-up, planned around your outfit, jewellery and lighting.", "Make-up for the wedding, sangeet and reception, each with its own look.", "Looks that hold through a long day and still feel like you."],
		["Book a trial if you can. It saves worry on the day.", "Tell me the ceremony time, and we'll work backwards.", "Mention skin allergies and any family members who need make-up too."]],
	"eyebrow-threading": [
		["Eyebrow shaping, upper lip and chin threading.", "Neat brows that follow your natural shape.", "I take a little at a time and check with you as I go."],
		["Tell me if you like them thick, thin or just tidied.", "Using retinol or acne cream? Let me know first.", "Redness usually settles soon, so avoid booking right before an event."]],
	"facial": [
		["Cleansing, gentle scrub, massage and a mask to suit your skin.", "Simple facials that leave your skin calm, not irritated.", "I look at your skin first and choose products after that."],
		["Tell me about allergies, acne treatment or sensitive skin.", "New to facials? Book a week before any event.", "Tell me which products you use now."]],
	"makeup": [
		["Make-up for parties, photos and family functions.", "Light everyday looks or a full evening look.", "I match the make-up to your outfit and how long you'll wear it."],
		["Send a photo of the outfit and a look you like.", "Tell me about allergies, and if you wear lenses.", "Day event or evening? The lighting changes what works."]],
	"mehndi": [
		["Arabic, Rajasthani and simple modern mehndi designs.", "Bridal hands and feet, or quick designs for guests.", "I draw by hand, so names and small details are easy to add."],
		["Send designs you like and say how far up the arm you want it.", "For a group, tell me how many hands to plan for.", "Leave it on for a few hours for a deeper colour."]],
	"waxing": [
		["Arms, legs, underarms and full-body waxing, at home.", "Quick, careful waxing with fresh strips and spatulas.", "I test the heat first and go gently on sensitive areas."],
		["Tell me about sensitive skin, allergies or recent sunburn.", "Hair about as long as a grain of rice waxes best.", "First time? Say so and I'll explain each step."]],
	"nail-studio": [
		["Manicures, pedicures, gel polish and nail art.", "Tidy everyday nails or something more fun.", "I care for the nail first, then the colour."],
		["Send a photo of the design you want.", "Already wearing gel or extensions? Tell me, since removal takes time.", "A table with good light helps a lot."]],
	"babysitting": [
		["I look after children while you work, rest or go out.", "Playtime, snacks, homework and bedtime stories.", "Screens stay off unless you say otherwise. We draw, build and read."],
		["Tell me their ages, allergies and usual routine.", "Meet me on a short visit first, so your child knows me.", "Leave a number I can reach you on, and one for a relative."]],
	"child-tutoring": [
		["I help with school maths, science and English, at your child's pace.", "Homework help and exam practice, without the pressure.", "We start with what's confusing, then practise until it isn't."],
		["Tell me the class, the board and the hardest subject.", "Share a recent test paper so I can see where to begin.", "A quiet table and an hour without phones is a good start."]],
	"nutritionist": [
		["Meal plans built around the food you already cook.", "Small, steady changes instead of strict diets.", "We go through a normal day of eating, then change one thing at a time."],
		["Tell me about medical conditions, and keep your doctor informed.", "Write down what you eat for three days before we talk.", "Let me know what you can't give up. We'll plan around it."]],
	"yoga-instructor": [
		["Gentle yoga at home for beginners and people getting back to it.", "Stretching, breathing and balance, one to one.", "Short, regular sessions that fit around your day."],
		["Tell me about back, knee or blood pressure problems.", "Wear something loose and avoid a heavy meal before.", "Say what you want from it: flexibility, strength or better sleep."]],
};
const OTHER = [
	["I take on jobs around the home, big or small.", "Tell me what needs doing and we'll agree on it before I start."],
	["Describe the job in chat, with a photo if you can.", "Tell me anything I should know about parking or entry.", "Ask me anything before you book."]];

/** The nth demo bio for a service. The first nine for one service are all different. */
function demoBio(slug, n = 0) {
	const [does, tips] = BIOS[slug] || OTHER;
	return `${does[n % does.length]} ${tips[(n + Math.floor(n / does.length)) % tips.length]}`;
}

/** Every bio demoBio can write, which is how scripts recognise a demo provider. */
function allDemoBios() {
	return [...Object.values(BIOS), OTHER].flatMap(([does, tips]) => does.flatMap((line) => tips.map((tip) => `${line} ${tip}`)));
}

module.exports = { demoBio, allDemoBios, BIOS, FEMALE_SERVICES, MALE_SERVICES };
